import { ClientOnly, useNavigate } from "@tanstack/react-router";
import { Edit3, MoreVertical, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import Dropdown from "@/components/ui/dropdown";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { formatDate } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import type { PostListItem } from "../types";

interface PostRowProps {
  post: PostListItem;
  selected: boolean;
  onSelectChange: (checked: boolean) => void;
  onDelete: (post: PostListItem) => void;
}

export function PostRow({
  post,
  selected,
  onSelectChange,
  onDelete,
}: PostRowProps) {
  const navigate = useNavigate();

  const handleEdit = () => {
    navigate({
      to: "/admin/posts/edit/$id",
      params: { id: String(post.id) },
    });
  };

  if (isFlare) {
    return (
      <article
        data-selected={selected}
        className="flare-admin-list-row flare-post-row grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 md:grid-cols-[auto_minmax(0,1fr)_auto_auto] md:items-center"
      >
        <Checkbox
          checked={selected}
          onCheckedChange={onSelectChange}
          aria-label={m.admin_posts_select_post()}
          className="mt-1"
        />
        <div className="min-w-0 flex-1 space-y-2">
          <button
            type="button"
            onClick={handleEdit}
            className="block text-left text-base font-semibold leading-7 text-foreground hover:text-primary"
          >
            <span className="break-words">{post.title}</span>
          </button>
          <p className="line-clamp-2 text-sm leading-6 text-muted-foreground md:line-clamp-1">
            {post.summary || m.admin_posts_no_summary()}
          </p>
        </div>
        <div className="col-start-2 flex flex-wrap items-center gap-2 md:col-start-auto md:max-w-56">
          <StatusBadge status={post.status} />
          <VisibilityBadge
            visibility={post.visibility}
            passwordChannel={post.passwordChannel}
          />
          <span className="text-xs text-muted-foreground">
            <ClientOnly fallback="—">{formatDate(post.updatedAt)}</ClientOnly>
          </span>
        </div>
        <div className="col-start-2 flex shrink-0 gap-1 md:col-start-auto">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleEdit}
            aria-label={m.admin_posts_action_edit()}
          >
            <Edit3 size={15} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onDelete(post)}
            aria-label={m.admin_posts_action_delete()}
            className="text-destructive"
          >
            <Trash2 size={15} />
          </Button>
        </div>
      </article>
    );
  }

  if (isFuwari) {
    return (
      <div className="group px-4 py-4 flex flex-col md:grid md:grid-cols-12 gap-4 items-center hover:bg-(--fuwari-btn-plain-bg-hover) transition-colors relative border-b border-(--fuwari-input-border) last:border-0">
        {/* Select Column (desktop) */}
        <div className="hidden md:flex md:col-span-1 items-center justify-start">
          <Checkbox
            checked={selected}
            onCheckedChange={onSelectChange}
            aria-label={m.admin_posts_select_post()}
          />
        </div>

        {/* Main Content: Info Block */}
        <div
          className="md:col-span-5 min-w-0 cursor-pointer group/title w-full flex flex-col gap-1"
          onClick={handleEdit}
        >
          {/* Metadata Header: ID */}
          <div className="flex items-center gap-3">
            <Checkbox
              className="md:hidden"
              checked={selected}
              onCheckedChange={onSelectChange}
              aria-label={m.admin_posts_select_post()}
              onClick={(e) => e.stopPropagation()}
            />
            <span className="text-xs sm:text-sm fuwari-text-30 font-medium">
              #{post.id.toString().padStart(3, "0")}
            </span>
          </div>

          {/* Title */}
          <h3 className="text-base sm:text-lg font-bold fuwari-text-90 tracking-tight group-hover/title:text-(--fuwari-primary) transition-colors truncate">
            {post.title}
          </h3>

          {/* Summary */}
          <p className="text-xs sm:text-sm fuwari-text-50 truncate max-w-3xl">
            {post.summary || m.admin_posts_no_summary()}
          </p>
        </div>

        {/* Middle side: Status */}
        <div className="md:col-span-3 flex items-center gap-2 flex-wrap">
          <StatusBadge status={post.status} />
          <VisibilityBadge
            visibility={post.visibility}
            passwordChannel={post.passwordChannel}
          />
        </div>

        {/* Right Side: Date & Actions (Desktop Split) */}
        <div className="w-full flex items-center gap-4 mt-2 md:mt-0 md:contents">
          {/* Smart Date Display */}
          <div className="md:col-span-2 flex flex-col items-start gap-1 md:justify-self-start">
            <div className="flex items-center gap-2 text-xs sm:text-sm fuwari-text-50">
              <span>
                {post.status === "published"
                  ? m.admin_posts_time_published()
                  : m.admin_posts_time_modified()}
              </span>
              <ClientOnly fallback={<span>-</span>}>
                {post.status === "published"
                  ? formatDate(post.publishedAt || post.createdAt)
                  : formatDate(post.updatedAt)}
              </ClientOnly>
            </div>
          </div>

          {/* Actions (Desktop Only) */}
          <div className="hidden md:flex md:col-span-1 items-center gap-1 opacity-0 group-hover:opacity-100 transition-all duration-200 justify-end">
            <Button
              variant="ghost"
              size="icon"
              onClick={(e) => {
                e.stopPropagation();
                handleEdit();
              }}
              className="h-8 w-8"
              title={m.admin_posts_action_edit()}
            >
              <Edit3 size={14} strokeWidth={1.5} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 hover:text-destructive"
              title={m.admin_posts_action_delete()}
              onClick={(e) => {
                e.stopPropagation();
                onDelete(post);
              }}
            >
              <Trash2 size={14} strokeWidth={1.5} />
            </Button>
          </div>

          {/* Mobile Dropdown (Hidden on Desktop) */}
          <div className="md:hidden ml-auto">
            <Dropdown
              trigger={
                <Button variant="ghost" size="icon" className="h-8 w-8">
                  <MoreVertical size={16} strokeWidth={1.5} />
                </Button>
              }
              items={[
                {
                  label: m.admin_posts_action_edit_post(),
                  icon: <Edit3 size={14} strokeWidth={1.5} />,
                  onClick: handleEdit,
                },
                {
                  label: m.admin_posts_action_delete_post(),
                  icon: <Trash2 size={14} strokeWidth={1.5} />,
                  onClick: () => onDelete(post),
                  danger: true,
                },
              ]}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="group px-4 py-4 flex flex-col md:grid md:grid-cols-12 gap-4 items-center hover:bg-muted/30 transition-all duration-200 relative border-b border-border/30 last:border-0">
      {/* Select Column (desktop) */}
      <div className="hidden md:flex md:col-span-1 items-center justify-start">
        <Checkbox
          checked={selected}
          onCheckedChange={onSelectChange}
          aria-label={m.admin_posts_select_post()}
        />
      </div>

      {/* Main Content: Info Block */}
      <div
        className="md:col-span-5 min-w-0 cursor-pointer group/title w-full flex flex-col gap-1"
        onClick={handleEdit}
      >
        {/* Metadata Header: ID */}
        <div className="flex items-center gap-3">
          <Checkbox
            className="md:hidden"
            checked={selected}
            onCheckedChange={onSelectChange}
            aria-label={m.admin_posts_select_post()}
            onClick={(e) => e.stopPropagation()}
          />
          <span className="font-mono text-muted-foreground text-[10px] tracking-widest">
            #{post.id.toString().padStart(3, "0")}
          </span>
        </div>

        {/* Title */}
        <h3 className="font-serif font-medium text-lg text-foreground tracking-tight group-hover/title:underline underline-offset-4 decoration-border/50 transition-all truncate">
          {post.title}
        </h3>

        {/* Summary */}
        <p className="text-xs text-muted-foreground truncate max-w-3xl font-mono opacity-70">
          {post.summary || m.admin_posts_no_summary()}
        </p>
      </div>

      {/* Middle side: Status */}
      <div className="md:col-span-3 flex items-center gap-4">
        <StatusBadge status={post.status} />
        <VisibilityBadge
          visibility={post.visibility}
          passwordChannel={post.passwordChannel}
        />
      </div>

      {/* Right Side: Date & Actions (Desktop Split) */}
      <div className="w-full flex items-center gap-6 mt-2 md:mt-0 md:contents">
        {/* Smart Date Display */}
        <div className="md:col-span-2 flex flex-col items-start gap-1 md:justify-self-start">
          <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-widest text-muted-foreground">
            <span className="opacity-50">
              {post.status === "published"
                ? m.admin_posts_time_published()
                : m.admin_posts_time_modified()}
            </span>
            <ClientOnly fallback={<span>-</span>}>
              {post.status === "published"
                ? formatDate(post.publishedAt || post.createdAt)
                : formatDate(post.updatedAt)}
            </ClientOnly>
          </div>
        </div>

        {/* Actions (Desktop Only) */}
        <div className="hidden md:flex md:col-span-1 items-center gap-1 opacity-0 group-hover:opacity-100 transition-all duration-200 justify-end">
          <Button
            variant="ghost"
            size="icon"
            onClick={(e) => {
              e.stopPropagation();
              handleEdit();
            }}
            className="h-8 w-8 text-muted-foreground hover:text-foreground hover:bg-transparent rounded-none"
            title={m.admin_posts_action_edit()}
          >
            <Edit3 size={14} strokeWidth={1.5} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-transparent rounded-none"
            title={m.admin_posts_action_delete()}
            onClick={(e) => {
              e.stopPropagation();
              onDelete(post);
            }}
          >
            <Trash2 size={14} strokeWidth={1.5} />
          </Button>
        </div>

        {/* Mobile Dropdown (Hidden on Desktop) */}
        <div className="md:hidden ml-auto">
          <Dropdown
            trigger={
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground rounded-none"
              >
                <MoreVertical size={16} />
              </Button>
            }
            items={[
              {
                label: m.admin_posts_action_edit_post(),
                icon: <Edit3 size={14} strokeWidth={1.5} />,
                onClick: handleEdit,
              },
              {
                label: m.admin_posts_action_delete_post(),
                icon: <Trash2 size={14} strokeWidth={1.5} />,
                onClick: () => onDelete(post),
                danger: true,
              },
            ]}
          />
        </div>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge
      variant="outline"
      className={
        isFlare
          ? `rounded-full border-transparent px-2 py-1 text-xs font-medium ${status === "published" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground"}`
          : isFuwari
            ? "text-xs px-2.5 py-1 font-medium rounded-lg border-transparent " +
              (status === "published"
                ? "bg-(--fuwari-primary)/10 text-(--fuwari-primary)"
                : status === "draft"
                  ? "bg-(--fuwari-btn-regular-bg) fuwari-text-75"
                  : "bg-amber-500/10 text-amber-600 dark:text-amber-400")
            : "text-[9px] px-2 py-0.5 uppercase tracking-widest font-mono font-normal rounded-none border border-border/50 shadow-none bg-transparent " +
              (status === "published"
                ? "text-emerald-600 border-emerald-500/30"
                : status === "draft"
                  ? "text-muted-foreground border-border"
                  : "text-amber-600 border-amber-500/30")
      }
    >
      {isFuwari || isFlare
        ? status === "published"
          ? m.admin_posts_status_published()
          : status === "draft"
            ? m.admin_posts_status_draft()
            : m.admin_posts_status_pending()
        : "[ " +
          (status === "published"
            ? m.admin_posts_status_published()
            : status === "draft"
              ? m.admin_posts_status_draft()
              : m.admin_posts_status_pending()) +
          " ]"}
    </Badge>
  );
}

function VisibilityBadge({
  visibility,
  passwordChannel,
}: {
  visibility: PostListItem["visibility"];
  passwordChannel: PostListItem["passwordChannel"];
}) {
  if (visibility === "public") return null;

  const label =
    visibility === "private"
      ? m.access_gate_eyebrow_private()
      : m.access_gate_eyebrow_password();

  return (
    <Badge
      variant="outline"
      className={
        isFlare
          ? "rounded-full border-transparent bg-violet-500/10 px-2 py-1 text-xs text-violet-700 dark:text-violet-400"
          : isFuwari
            ? "text-xs px-2.5 py-1 font-medium rounded-lg border-transparent bg-violet-500/10 text-violet-600 dark:text-violet-400"
            : "text-[9px] px-2 py-0.5 uppercase tracking-widest font-mono font-normal rounded-none border border-border/50 shadow-none bg-transparent text-violet-600 border-violet-500/30"
      }
      title={passwordChannel ?? undefined}
    >
      {isFuwari || isFlare ? label : `[${label}]`}
    </Badge>
  );
}
