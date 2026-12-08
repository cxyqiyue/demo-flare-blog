import { Select } from "@/components/ui/select";
import { Check, Copy, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { m } from "@/paraglide/messages";
import type {
  ArticleAction,
  ArticleApproval,
  AutomationPolicy,
} from "../automation";
import {
  type ConnectionKey,
  connectionButton,
  connectionInput,
  connectionPanel,
  connectionPrimaryButton,
  connectionRequest,
} from "./browser-client";

type ArticleReview = {
  id: number;
  title: string;
  status: "draft" | "published";
  saveToken: string;
};
type RevisionReview = { id: number; title: string; createdAt: string | null };
const ACTIONS: ArticleAction[] = [
  "update",
  "publish",
  "unpublish",
  "sync",
  "pin",
  "backup",
  "upload",
  "restore",
  "revision-delete",
  "delete",
];
function actionLabel(action: ArticleAction) {
  return {
    update: m.automation_action_update,
    delete: m.automation_action_delete,
    publish: m.automation_action_publish,
    unpublish: m.automation_action_unpublish,
    sync: m.automation_action_sync,
    restore: m.automation_action_restore,
    pin: m.automation_action_pin,
    backup: m.automation_action_backup,
    "revision-delete": m.automation_action_revision_delete,
    upload: m.automation_action_upload,
  }[action]();
}
function approvalReceipt(approval: ArticleApproval) {
  return JSON.stringify(
    {
      approvalId: approval.id,
      keyId: approval.keyId,
      postId: approval.postId,
      action: approval.action,
      saveToken: approval.saveToken,
      ...(approval.revisionId === null
        ? {}
        : { revisionId: approval.revisionId }),
      expiresAt: new Date(approval.expiresAt).toISOString(),
    },
    null,
    2,
  );
}

export function ArticleApprovalPanel({
  keys,
  policy,
}: {
  keys: ConnectionKey[];
  policy: AutomationPolicy | null;
}) {
  const reviewId = useId();
  const [approvals, setApprovals] = useState<ArticleApproval[]>([]);
  const [keyId, setKeyId] = useState("");
  const [postId, setPostId] = useState("");
  const [action, setAction] = useState<ArticleAction>("update");
  const [post, setPost] = useState<ArticleReview | null>(null);
  const [revisions, setRevisions] = useState<RevisionReview[]>([]);
  const [revisionId, setRevisionId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<ArticleApproval | null>(null);
  const [copied, setCopied] = useState("");
  const needsRevision = action === "restore" || action === "revision-delete";
  const currentKeys = keys.filter(
    (key) =>
      !key.revokedAt &&
      (key.expiresAt === null || key.expiresAt > Date.now()) &&
      key.binding &&
      key.binding.mode === policy?.mode &&
      key.binding.generation === policy?.generation &&
      key.scopes.includes("posts:write") &&
      (action !== "upload" || key.scopes.includes("media:write")),
  );
  const selectedKey = currentKeys.find((key) => key.id === keyId);
  const selectedRevision = revisions.find(
    (revision) => revision.id === Number(revisionId),
  );
  const validPostId =
    Number.isSafeInteger(Number(postId)) && Number(postId) > 0;
  const loadApprovals = useCallback(async () => {
    setApprovals(
      await connectionRequest<ArticleApproval[]>("/connections/approvals"),
    );
  }, []);
  useEffect(() => {
    setConfirmed(false);
    setPost(null);
    setRevisions([]);
    setReceipt(null);
    void loadApprovals().catch(() =>
      setError(m.automation_approvals_load_error()),
    );
  }, [loadApprovals, policy?.generation]);
  const refresh = async () => {
    setBusy(true);
    setError("");
    try {
      await loadApprovals();
      // Recovery only reads receipts. A subsequent grant still requires another explicit confirmation.
      setUnknown(false);
    } catch {
      setError(m.automation_approvals_load_error());
    } finally {
      setBusy(false);
    }
  };
  const loadArticle = async () => {
    if (busy || !validPostId) return;
    setBusy(true);
    setError("");
    setPost(null);
    setConfirmed(false);
    setRevisionId("");
    try {
      const [article, history] = await Promise.all([
        connectionRequest<ArticleReview>(
          `/connections/posts/${Number(postId)}`,
        ),
        connectionRequest<RevisionReview[]>(
          `/connections/posts/${Number(postId)}/revisions`,
        ),
      ]);
      setPost(article);
      setRevisions(history);
    } catch {
      setError(m.automation_article_load_error());
    } finally {
      setBusy(false);
    }
  };
  const grant = async () => {
    if (
      !post ||
      !selectedKey ||
      !confirmed ||
      busy ||
      unknown ||
      (needsRevision && !selectedRevision)
    )
      return;
    const revisionText =
      needsRevision && selectedRevision ? ` #${selectedRevision.id}` : "";
    if (
      !window.confirm(
        m.automation_approve_confirm({
          title: post.title || `#${post.id}`,
          action: `${actionLabel(action)}${revisionText}`,
          connection: selectedKey.name,
        }),
      )
    )
      return;
    setBusy(true);
    setError("");
    setReceipt(null);
    setConfirmed(false);
    try {
      const result = await connectionRequest<ArticleApproval>(
        "/connections/approvals",
        "POST",
        {
          keyId: selectedKey.id,
          postId: post.id,
          saveToken: post.saveToken,
          action,
          ...(needsRevision && selectedRevision
            ? { revisionId: selectedRevision.id }
            : {}),
        },
      );
      const issued = {
        ...result,
        postTitle: post.title,
        keyName: selectedKey.name,
        keyPrefix: selectedKey.prefix,
      };
      setReceipt(issued);
      setApprovals((current) => [issued, ...current]);
    } catch {
      setUnknown(true);
      setError(m.automation_approval_unknown());
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (approval: ArticleApproval) => {
    if (busy || !window.confirm(m.automation_approval_revoke_confirm())) return;
    setBusy(true);
    setError("");
    try {
      await connectionRequest(
        `/connections/approvals/${approval.id}`,
        "DELETE",
      );
      await loadApprovals();
      if (receipt?.id === approval.id) setReceipt(null);
    } catch {
      setError(m.automation_approval_revoke_unknown());
    } finally {
      setBusy(false);
    }
  };
  const copy = async (approval: ArticleApproval) => {
    try {
      await navigator.clipboard.writeText(approvalReceipt(approval));
      setCopied(approval.id);
    } catch {
      setError(m.automation_copy_error());
    }
  };
  const state = (approval: ArticleApproval) => {
    if (approval.revokedAt) return m.connections_revoked();
    if (approval.consumedAt) return m.automation_approval_consumed();
    if (approval.expiresAt <= Date.now()) return m.connections_expired();
    if (
      approval.mode !== policy?.mode ||
      approval.generation !== policy?.generation
    )
      return m.automation_connection_invalidated();
    return m.automation_approval_available();
  };
  return (
    <section className={connectionPanel} aria-busy={busy}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            <ShieldCheck size={18} className="text-primary" />
            {m.automation_approval_title()}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {m.automation_approval_description()}
          </p>
        </div>
        <button
          type="button"
          className={connectionButton}
          disabled={busy}
          onClick={() => void refresh()}
        >
          <RefreshCw size={15} />
          {m.automation_review_approvals()}
        </button>
      </div>
      {error ? (
        <p
          role="alert"
          className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <label className="space-y-2 text-sm font-medium">
          {m.automation_approval_connection()}
          <Select
            value={keyId}
            className={connectionInput}
            disabled={busy}
            onChange={(event) => {
              setKeyId(event.target.value);
              setConfirmed(false);
            }}
          >
            <option value="">{m.automation_select_connection()}</option>
            {currentKeys.map((key) => (
              <option key={key.id} value={key.id}>
                {key.name} · {key.prefix}…
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-2 text-sm font-medium">
          {m.automation_approval_action()}
          <Select
            value={action}
            className={connectionInput}
            disabled={busy}
            onChange={(event) => {
              setAction(event.target.value as ArticleAction);
              setConfirmed(false);
              setRevisionId("");
            }}
          >
            {ACTIONS.map((item) => (
              <option key={item} value={item}>
                {actionLabel(item)}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {currentKeys.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {m.automation_no_write_connection()}
        </p>
      ) : null}
      <div className="mt-4 flex flex-col items-start gap-3 sm:flex-row sm:items-end">
        <label className="w-full flex-1 space-y-2 text-sm font-medium">
          {m.automation_approval_post_id()}
          <input
            type="number"
            min={1}
            step={1}
            className={connectionInput}
            value={postId}
            disabled={busy}
            onChange={(event) => {
              setPostId(event.target.value);
              setPost(null);
              setRevisions([]);
              setConfirmed(false);
            }}
          />
        </label>
        <button
          type="button"
          className={`${connectionButton} shrink-0`}
          disabled={busy || !validPostId || !policy || policy.mode === "off"}
          onClick={() => void loadArticle()}
        >
          {m.automation_load_article()}
        </button>
      </div>
      {post ? (
        <div className="mt-4 space-y-3 rounded-xl border border-border/60 bg-muted/30 p-4">
          <p className="text-sm font-semibold">
            #{post.id} · {post.title || m.automation_untitled_article()}
          </p>
          <p className="text-xs text-muted-foreground">
            {post.status === "published"
              ? m.automation_post_published()
              : m.automation_post_draft()}{" "}
            · {m.automation_latest_version_loaded()}
          </p>
          {needsRevision ? (
            <label className="block space-y-2 text-sm font-medium">
              {m.automation_approval_revision()}
              <Select
                value={revisionId}
                className={connectionInput}
                disabled={busy}
                onChange={(event) => {
                  setRevisionId(event.target.value);
                  setConfirmed(false);
                }}
              >
                <option value="">{m.automation_select_revision()}</option>
                {revisions.map((revision) => (
                  <option key={revision.id} value={revision.id}>
                    #{revision.id} · {revision.title} ·{" "}
                    {revision.createdAt
                      ? new Date(revision.createdAt).toLocaleString()
                      : "—"}
                  </option>
                ))}
              </Select>
            </label>
          ) : null}
          <label
            htmlFor={reviewId}
            className="flex items-start gap-3 text-sm leading-relaxed"
          >
            <input
              id={reviewId}
              type="checkbox"
              checked={confirmed}
              disabled={
                busy ||
                unknown ||
                !selectedKey ||
                (needsRevision && !selectedRevision)
              }
              onChange={(event) => setConfirmed(event.target.checked)}
              className="mt-1 h-4 w-4 shrink-0 accent-primary"
            />
            <span>
              {m.automation_review_one_action({
                action: actionLabel(action),
                title: post.title || `#${post.id}`,
              })}
            </span>
          </label>
        </div>
      ) : null}
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        {m.automation_approval_limits()}
      </p>
      <button
        type="button"
        className={`${connectionPrimaryButton} mt-4`}
        disabled={
          busy ||
          unknown ||
          !post ||
          !selectedKey ||
          !confirmed ||
          (needsRevision && !selectedRevision)
        }
        onClick={() => void grant()}
      >
        {m.automation_approve_once()}
      </button>
      {receipt ? (
        <div
          role="status"
          className="mt-5 space-y-3 rounded-xl border border-primary/40 bg-primary/5 p-4"
        >
          <h3 className="text-sm font-semibold">
            {m.automation_approval_created()}
          </h3>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {m.automation_approval_receipt_help()}
          </p>
          <pre className="overflow-x-auto rounded-lg bg-background p-3 text-xs">
            <code>{approvalReceipt(receipt)}</code>
          </pre>
          <button
            type="button"
            className={connectionButton}
            onClick={() => void copy(receipt)}
          >
            {copied === receipt.id ? <Check size={15} /> : <Copy size={15} />}
            {copied === receipt.id
              ? m.connections_copied()
              : m.automation_copy_approval()}
          </button>
        </div>
      ) : null}
      <div className="mt-6 border-t border-border/60 pt-5">
        <h3 className="text-sm font-semibold">
          {m.automation_approval_history()}
        </h3>
        {approvals.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            {m.automation_approval_empty()}
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-border/50">
            {approvals.map((approval) => (
              <li key={approval.id} className="space-y-2 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm">
                    #{approval.postId} ·{" "}
                    {approval.postTitle || m.automation_untitled_article()}
                  </strong>
                  <span className="rounded-full bg-muted px-2 py-1 text-xs">
                    {state(approval)}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {actionLabel(approval.action)}
                  {approval.revisionId === null
                    ? ""
                    : ` · #${approval.revisionId}`}{" "}
                  · {approval.keyName || approval.keyId} ·{" "}
                  {m.connections_expires()}:{" "}
                  {new Date(approval.expiresAt).toLocaleString()}
                </p>
                <code className="block break-all text-xs">{approval.id}</code>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={connectionButton}
                    onClick={() => void copy(approval)}
                  >
                    {copied === approval.id ? (
                      <Check size={14} />
                    ) : (
                      <Copy size={14} />
                    )}
                    {copied === approval.id
                      ? m.connections_copied()
                      : m.automation_copy_approval()}
                  </button>
                  {!approval.revokedAt && !approval.consumedAt ? (
                    <button
                      type="button"
                      className={`${connectionButton} text-destructive`}
                      disabled={busy}
                      onClick={() => void revoke(approval)}
                    >
                      <Trash2 size={14} />
                      {m.connections_revoke()}
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
