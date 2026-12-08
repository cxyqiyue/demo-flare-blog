import { createFileRoute } from "@tanstack/react-router";
import {
  Check,
  Copy,
  KeyRound,
  Link2,
  RefreshCw,
  Shield,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/select";
import type { AutomationPolicy } from "@/features/agent-api/automation";
import { ArticleApprovalPanel } from "@/features/agent-api/components/article-approval-panel";
import {
  AutomationModeControl,
  automationModeLabel,
} from "@/features/agent-api/components/automation-mode-control";
import {
  ConnectionError,
  type ConnectionKey,
  type ConnectionPairing,
  connectionRequest as request,
} from "@/features/agent-api/components/browser-client";
import {
  AGENT_SCOPES,
  type AgentScope,
  DEFAULT_AGENT_SCOPES,
  KeyExpirySchema,
  MAX_KEY_LIFETIME_DAYS,
} from "@/features/agent-api/contracts";

import { m } from "@/paraglide/messages";

export const Route = createFileRoute("/admin/connections")({
  ssr: "data-only",
  component: ConnectionsPage,
  loader: () => ({ title: m.connections_title() }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title }] }),
});
const receiptStorageKey = "agent-connection-pending-receipt";
const panel =
  "rounded-2xl border border-border/60 bg-card p-5 sm:p-6 shadow-sm";
const buttonBase =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border/70 px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";
const button = `${buttonBase} hover:bg-muted`;
const primaryButton = `${buttonBase} bg-primary text-primary-foreground hover:bg-primary/90`;
const inputClass =
  "min-h-11 w-full rounded-xl border border-border/70 bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
const stamp = (value: number) => new Date(value).toLocaleString();
function scopeCopy(scope: AgentScope) {
  return {
    "posts:read": {
      label: m.connections_scope_posts_read(),
      description: m.connections_scope_posts_read_desc(),
    },
    "posts:write": {
      label: m.connections_scope_posts_write(),
      description: m.connections_scope_posts_write_desc(),
    },
    "taxonomy:read": {
      label: m.connections_scope_taxonomy_read(),
      description: m.connections_scope_taxonomy_read_desc(),
    },
    "media:write": {
      label: m.connections_scope_media_write(),
      description: m.connections_scope_media_write_desc(),
    },
  }[scope];
}
function stateLabel(state: ConnectionPairing["state"]) {
  return {
    pending: m.connections_state_pending,
    claiming: m.connections_state_claiming,
    issued: m.connections_state_issued,
    cancelled: m.connections_state_cancelled,
    failed: m.connections_state_failed,
    expired: m.connections_expired,
  }[state]();
}
export function ConnectionsPage() {
  const session = Route.useRouteContext().session;
  const canCreate = session.user.isSuperAdmin === true;
  const [keys, setKeys] = useState<ConnectionKey[]>([]);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<AgentScope[]>([...DEFAULT_AGENT_SCOPES]);
  const [expiryPreset, setExpiryPreset] = useState("month");
  const [customExpiryUnit, setCustomExpiryUnit] = useState<
    "days" | "months" | "years"
  >("days");
  const [customExpiryValue, setCustomExpiryValue] = useState(30);
  const expiresIn =
    expiryPreset === "permanent"
      ? { unit: "permanent" as const }
      : expiryPreset === "custom"
        ? { unit: customExpiryUnit, value: customExpiryValue }
        : expiryPreset === "7d"
          ? { unit: "days" as const, value: 7 }
          : expiryPreset === "month"
            ? { unit: "months" as const, value: 1 }
            : expiryPreset === "6m"
              ? { unit: "months" as const, value: 6 }
              : { unit: "years" as const, value: 1 };
  const invalidExpiry = !KeyExpirySchema.safeParse(expiresIn).success;
  const maxExpiryValue = Math.floor(
    MAX_KEY_LIFETIME_DAYS /
      (customExpiryUnit === "months"
        ? 30
        : customExpiryUnit === "years"
          ? 365
          : 1),
  );
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [pairing, setPairing] = useState<ConnectionPairing | null>(null);
  const [pairCode, setPairCode] = useState<string | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [receiptFound, setReceiptFound] = useState(false);
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("");
  const [policy, setPolicy] = useState<AutomationPolicy | null>(null);
  const generationRef = useRef<number | null>(null);
  const loadKeys = useCallback(async () => {
    setKeys(await request<ConnectionKey[]>("/connections/keys"));
  }, []);
  useEffect(() => {
    setOrigin(window.location.origin);
    setReceiptId(sessionStorage.getItem(receiptStorageKey));
    void loadKeys()
      .catch(() => setError(m.connections_error()))
      .finally(() => setLoading(false));
    return () => {
      /* Secrets live only in component state; never in browser storage. */
    };
  }, [loadKeys]);
  const onPolicyChange = useCallback(
    (current: AutomationPolicy) => {
      if (
        generationRef.current !== null &&
        generationRef.current !== current.generation
      ) {
        setSecret(null);
        setPairCode(null);
        setPairing(null);
        void loadKeys().catch(() => setError(m.connections_error()));
      }
      generationRef.current = current.generation;
      setPolicy(current);
    },
    [loadKeys],
  );
  const trackReceipt = (id: string | null) => {
    setReceiptId(id);
    setReceiptFound(false);
    if (id) sessionStorage.setItem(receiptStorageKey, id);
    else sessionStorage.removeItem(receiptStorageKey);
  };
  const create = async (kind: "keys" | "pairings") => {
    if (
      busy ||
      receiptId ||
      secret ||
      !canCreate ||
      !policy ||
      invalidExpiry ||
      policy.mode === "off"
    )
      return;
    const requestId = crypto.randomUUID();
    trackReceipt(requestId);
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      const data = { name, scopes, expiresIn, requestId };
      if (kind === "keys") {
        const result = await request<{ key: ConnectionKey; token: string }>(
          "/connections/keys",
          "POST",
          data,
        );
        setSecret(result.token);
      } else {
        const result = await request<{
          pairing: ConnectionPairing;
          code: string;
        }>("/connections/pairings", "POST", data);
        setPairing(result.pairing);
        setPairCode(result.code);
        trackReceipt(null);
      }
      await loadKeys();
    } catch (cause) {
      if (
        cause instanceof ConnectionError &&
        [
          "VALIDATION_ERROR",
          "FORBIDDEN",
          "BROWSER_SESSION_REQUIRED",
          "ORIGIN_REQUIRED",
          "ISSUANCE_NOT_ALLOWED",
          "AUTOMATION_DISABLED",
          "AUTOMATION_MODE_MISMATCH",
          "AUTOMATION_POLICY_CONFLICT",
          "RATE_LIMITED",
        ].includes(cause.code)
      ) {
        trackReceipt(null);
        setError(m.connections_create_failed());
      } else setError(m.connections_request_unknown());
    } finally {
      setBusy(false);
    }
  };
  const checkReceipt = async () => {
    if (!receiptId || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await request<{
        state: string;
        pairing?: ConnectionPairing;
      }>(`/connections/receipts/${receiptId}`);
      if (result.pairing) {
        setPairing(result.pairing);
        setPairCode(null);
      }
      if (result.state === "not_found") setError(m.connections_not_found());
      else if (result.state === "cancelled") {
        setSecret(null);
        setPairCode(null);
        setPairing(null);
        trackReceipt(null);
        await loadKeys();
      } else {
        setReceiptFound(true);
        await loadKeys();
      }
    } catch {
      setError(m.connections_request_unknown());
    } finally {
      setBusy(false);
    }
  };
  const cancelReceipt = async () => {
    if (
      !receiptId ||
      busy ||
      !window.confirm(m.connections_confirm_cancel_receipt())
    )
      return;
    setBusy(true);
    setError("");
    try {
      await request(`/connections/receipts/${receiptId}/cancel`, "POST");
      setSecret(null);
      setPairCode(null);
      setPairing(null);
      trackReceipt(null);
      await loadKeys();
    } catch {
      setError(m.connections_request_unknown());
    } finally {
      setBusy(false);
    }
  };
  const refreshPairing = useCallback(async () => {
    if (!pairing?.id) return;
    const result = await request<ConnectionPairing>(
      `/connections/pairings/${pairing.id}`,
    );
    setPairing(result);
    if (result.state !== "pending" && result.state !== "claiming") {
      setPairCode(null);
      await loadKeys();
    }
  }, [pairing?.id, loadKeys]);
  useEffect(() => {
    if (!pairing || !["pending", "claiming"].includes(pairing.state)) return;
    const timer = window.setInterval(() => {
      void refreshPairing().catch(() => {});
    }, 5000);
    return () => window.clearInterval(timer);
  }, [pairing, refreshPairing]);
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setError(m.connections_error());
    }
  };
  const revoke = async (id: string) => {
    if (!window.confirm(m.connections_confirm_revoke())) return;
    setBusy(true);
    setError("");
    try {
      await request(`/connections/keys/${id}`, "DELETE");
      await loadKeys();
    } catch {
      setError(m.connections_error());
    } finally {
      setBusy(false);
    }
  };
  const toggle = (scope: AgentScope) =>
    setScopes((current) =>
      current.includes(scope)
        ? current.filter((item) => item !== scope)
        : [...current, scope],
    );
  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 pb-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-2 flex items-center gap-2 text-primary">
            <Shield size={20} />
            <span className="text-sm font-medium">
              {m.automation_connections_label()}
            </span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {m.connections_title()}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {m.connections_description()}
          </p>
        </div>
        {canCreate || session.user.role === "admin" ? (
          <a
            className={button}
            href="/admin/agent-guide"
            target="_blank"
            rel="noreferrer"
          >
            {m.connections_docs()}
          </a>
        ) : null}
      </header>
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
        >
          {error}
        </div>
      ) : null}
      {canCreate ? (
        <AutomationModeControl onPolicyChange={onPolicyChange} />
      ) : null}
      {canCreate ? (
        <section className={panel}>
          <label
            className="mb-2 block text-sm font-medium text-muted-foreground"
            htmlFor="agent-api-base"
          >
            {m.connections_api_url()}
          </label>
          <input
            id="agent-api-base"
            className={`${inputClass} font-mono`}
            value={`${origin}${policy?.mode === "mcp" ? "/mcp" : "/api/v1"}`}
            readOnly
            onFocus={(event) => event.target.select()}
          />
        </section>
      ) : null}
      {receiptId && !secret ? (
        <section className={`${panel} border-amber-500/40`}>
          <p className="text-sm" role="status">
            {receiptFound
              ? m.connections_receipt_found()
              : m.connections_request_unknown()}
          </p>
          <p className="mt-2 break-all text-sm text-muted-foreground">
            {m.connections_receipt_id()}: <code>{receiptId}</code>
          </p>
          <button
            type="button"
            className={`${button} mt-3`}
            disabled={busy}
            onClick={() => void checkReceipt()}
          >
            <RefreshCw size={15} />
            {m.connections_check_receipt()}
          </button>
          <button
            type="button"
            className={`${button} mt-3 ml-2`}
            disabled={busy}
            onClick={() => void cancelReceipt()}
          >
            {m.connections_cancel_receipt()}
          </button>
        </section>
      ) : null}
      {secret ? (
        <section className={`${panel} border-primary/40`}>
          <p className="mb-3 text-sm font-medium">
            {m.connections_secret_once()}
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              aria-label={m.connections_create_key()}
              className={`${inputClass} min-w-0 flex-1 font-mono`}
              value={secret}
              readOnly
              onFocus={(event) => event.target.select()}
            />
            <button
              type="button"
              className={button}
              onClick={() => void copy(secret)}
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? m.connections_copied() : m.connections_copy()}
            </button>
          </div>
          <button
            type="button"
            className={`${button} mt-3`}
            onClick={() => {
              setSecret(null);
              trackReceipt(null);
            }}
          >
            {m.connections_hide_secret()}
          </button>
        </section>
      ) : null}
      <section className={panel}>
        {!canCreate ? (
          <p className="text-sm text-muted-foreground">
            {m.connections_browser_only()}
          </p>
        ) : (
          <>
            <p className="mb-4 text-sm text-muted-foreground">
              {m.automation_connection_binding_help()}
            </p>
            <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
              <label className="space-y-2 text-sm font-medium">
                {m.connections_name()}
                <input
                  className={inputClass}
                  maxLength={80}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  autoComplete="off"
                />
              </label>
              <div className="space-y-2 text-sm font-medium">
                <label htmlFor="agent-expiry">{m.connections_lifetime()}</label>
                <Select
                  id="agent-expiry"
                  className={inputClass}
                  value={expiryPreset}
                  onChange={(event) => setExpiryPreset(event.target.value)}
                >
                  <option value="7d">{m.connections_expiry_7d()}</option>
                  <option value="month">{m.connections_expiry_1m()}</option>
                  <option value="6m">{m.connections_expiry_6m()}</option>
                  <option value="year">{m.connections_expiry_1y()}</option>
                  <option value="permanent">
                    {m.connections_expiry_permanent()}
                  </option>
                  <option value="custom">
                    {m.connections_expiry_custom()}
                  </option>
                </Select>
                {expiryPreset === "custom" ? (
                  <div className="grid grid-cols-[minmax(5rem,1fr)_minmax(8rem,1fr)] gap-2">
                    <input
                      aria-label={m.connections_expiry_custom_value()}
                      type="number"
                      min={1}
                      max={maxExpiryValue}
                      step={1}
                      className={inputClass}
                      value={
                        Number.isNaN(customExpiryValue) ? "" : customExpiryValue
                      }
                      onChange={(event) =>
                        setCustomExpiryValue(event.target.valueAsNumber)
                      }
                    />
                    <Select
                      aria-label={m.connections_expiry_custom_unit()}
                      className={inputClass}
                      value={customExpiryUnit}
                      onChange={(event) =>
                        setCustomExpiryUnit(
                          event.target.value as "days" | "months" | "years",
                        )
                      }
                    >
                      <option value="days">
                        {m.connections_expiry_days()}
                      </option>
                      <option value="months">
                        {m.connections_expiry_months()}
                      </option>
                      <option value="years">
                        {m.connections_expiry_years()}
                      </option>
                    </Select>
                  </div>
                ) : null}
                <p className="text-sm text-muted-foreground">
                  {m.connections_expiry_help()}
                </p>
              </div>
            </div>
            <fieldset className="mt-5">
              <legend className="mb-3 text-sm font-medium">
                {m.connections_scopes()}
              </legend>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {AGENT_SCOPES.map((scope) => (
                  <label
                    key={scope}
                    className="flex min-h-10 items-center gap-3 rounded-xl border border-border/60 px-3 py-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={scopes.includes(scope)}
                      onChange={() => toggle(scope)}
                      className="h-4 w-4 accent-primary"
                    />
                    <span>
                      <strong className="block">
                        {scopeCopy(scope).label}
                      </strong>
                      <code className="text-sm text-muted-foreground">
                        {scope}
                      </code>
                      <span className="block text-sm text-muted-foreground">
                        {scopeCopy(scope).description}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                {m.connections_readonly()}
              </p>
            </fieldset>
            <div className="mt-5 flex flex-wrap gap-3">
              <button
                type="button"
                className={primaryButton}
                disabled={
                  busy ||
                  !!receiptId ||
                  !!secret ||
                  !policy ||
                  policy.mode === "off" ||
                  !name.trim() ||
                  !scopes.length ||
                  invalidExpiry
                }
                onClick={() => void create("keys")}
              >
                <KeyRound size={16} />
                {m.connections_create_key()}
              </button>
              <button
                type="button"
                className={button}
                disabled={
                  busy ||
                  !!receiptId ||
                  !!secret ||
                  !policy ||
                  policy.mode === "off" ||
                  !name.trim() ||
                  !scopes.length ||
                  invalidExpiry
                }
                onClick={() => void create("pairings")}
              >
                <Link2 size={16} />
                {m.connections_create_pairing()}
              </button>
            </div>
          </>
        )}
      </section>
      {pairing ? (
        <section className={panel}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-semibold">{m.connections_pairing()}</h2>
            <span
              role="status"
              className="rounded-full bg-muted px-3 py-1 text-sm"
            >
              {stateLabel(pairing.state)}
            </span>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {m.connections_pairing_help()}
          </p>
          {pairCode && pairing.state === "pending" ? (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <code className="break-all rounded-xl bg-muted p-3 text-sm tracking-wider">
                {pairCode}
              </code>
              <button
                type="button"
                className={button}
                onClick={() => void copy(pairCode)}
              >
                <Copy size={16} />
                {copied ? m.connections_copied() : m.connections_copy()}
              </button>
            </div>
          ) : null}
          <p className="mt-3 text-sm text-muted-foreground">
            {m.connections_expires()}: {stamp(pairing.expiresAt)}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              className={button}
              onClick={() =>
                void refreshPairing().catch(() =>
                  setError(m.connections_error()),
                )
              }
            >
              <RefreshCw size={15} />
              {m.connections_refresh()}
            </button>
            {pairing.state === "pending" ? (
              <button
                type="button"
                className={button}
                onClick={() => {
                  void request<ConnectionPairing>(
                    `/connections/pairings/${pairing.id}`,
                    "DELETE",
                  )
                    .then((result) => {
                      setPairing(result);
                      setPairCode(null);
                    })
                    .catch(() => setError(m.connections_error()));
                }}
              >
                {m.connections_cancel_pairing()}
              </button>
            ) : null}
          </div>
        </section>
      ) : null}
      <section className={panel} aria-busy={loading}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-semibold">{m.connections_title()}</h2>
          <button
            type="button"
            className={button}
            disabled={busy}
            onClick={() =>
              void loadKeys().catch(() => setError(m.connections_error()))
            }
          >
            <RefreshCw size={15} />
            {m.connections_refresh()}
          </button>
        </div>
        {loading ? (
          <p className="text-sm text-muted-foreground">
            {m.connections_loading()}
          </p>
        ) : keys.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">
            {m.connections_no_keys()}
          </p>
        ) : (
          <ul className="divide-y divide-border/50">
            {keys.map((key) => (
              <li
                key={key.id}
                className="flex flex-col justify-between gap-4 py-4 sm:flex-row"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm">{key.name}</strong>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-sm">
                      {key.revokedAt
                        ? m.connections_revoked()
                        : key.expiresAt !== null && key.expiresAt <= Date.now()
                          ? m.connections_expired()
                          : !key.binding
                            ? m.automation_connection_invalidated()
                            : !canCreate || !policy
                              ? m.automation_connection_unverified()
                              : key.binding.mode !== policy.mode ||
                                  key.binding.generation !== policy.generation
                                ? m.automation_connection_invalidated()
                                : m.connections_active()}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-sm text-muted-foreground">
                    {key.prefix}…
                    {key.binding
                      ? ` · ${automationModeLabel(key.binding.mode)} · #${key.binding.generation}`
                      : ""}
                  </p>
                  <p className="mt-2 break-words text-sm text-muted-foreground">
                    {key.scopes
                      .map((scope) => scopeCopy(scope).label)
                      .join(" · ")}
                  </p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {m.connections_expires()}:{" "}
                    {key.expiresAt === null
                      ? m.connections_expiry_permanent()
                      : stamp(key.expiresAt)}{" "}
                    · {m.connections_last_used()}:{" "}
                    {key.lastUsedAt === null
                      ? m.connections_never()
                      : stamp(key.lastUsedAt)}
                  </p>
                </div>
                {!key.revokedAt ? (
                  <button
                    type="button"
                    className={`${button} self-start text-destructive`}
                    disabled={busy}
                    onClick={() => void revoke(key.id)}
                  >
                    <Trash2 size={15} />
                    {m.connections_revoke()}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      {canCreate ? <ArticleApprovalPanel keys={keys} policy={policy} /> : null}
    </div>
  );
}
