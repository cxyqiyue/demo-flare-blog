import { useQuery } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import type { JSONContent, Editor as TiptapEditor } from "@tiptap/react";
import { ChevronDown, History, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import TextareaAutosize from "react-textarea-autosize";
import { Editor } from "@/components/tiptap-editor";
import { Button } from "@/components/ui/button";
import ConfirmationModal from "@/components/ui/confirmation-modal";
import { CategorySelect } from "@/features/categories/components/category-select";
import { markdownToJsonContent } from "@/features/import-export/utils/markdown-parser";
import { jsonContentToMarkdown } from "@/features/import-export/utils/markdown-serializer";
import { extensions } from "@/features/posts/editor/config";
import type { PostRevisionSnapshot } from "@/features/posts/schema/post-revisions.schema";
import { generateStrongPassword } from "@/features/posts/utils/post-secret";
import { tagsAdminQueryOptions } from "@/features/tags/queries";
import { ContentRenderer as DefaultContentRenderer } from "@/features/theme/themes/default/components/content/content-renderer";
import { FlareAdminPanel } from "@/features/theme/themes/flare/components/admin/page";
import { ContentRenderer as FlareContentRenderer } from "@/features/theme/themes/flare/components/content/content-renderer";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { AiArticlePanel } from "./ai-article-panel";
import { EditorTableOfContents } from "./editor-table-of-contents";
import { useAutoSave, usePostActions } from "./hooks";
import { PostEditorHeader } from "./post-editor-header";
import { PostEditorHistoryPanel } from "./post-editor-history-panel";

const ContentRenderer = isFlare ? FlareContentRenderer : DefaultContentRenderer;

import { PostEditorMetadata } from "./post-editor-metadata";
import { PostEditorStatusBar } from "./post-editor-status-bar";
import type { PostEditorData, PostEditorProps } from "./types";

type EditorMode = "wysiwyg" | "markdown" | "preview";

export function PostEditor({
  initialData,
  onSave,
  canEditAuthor = false,
  authorCandidates = [],
}: PostEditorProps) {
  // Initialize post state from initialData (always provided)
  const [post, setPost] = useState<PostEditorData>(() => ({
    saveToken: initialData.saveToken,
    title: initialData.title,
    summary: initialData.summary,
    slug: initialData.slug,
    status: initialData.status,
    readTimeInMinutes: initialData.readTimeInMinutes,
    contentJson: initialData.contentJson ?? null,
    publishedAt: initialData.publishedAt,
    pinnedAt: initialData.pinnedAt,
    tagIds: initialData.tagIds,
    categoryId: initialData.categoryId ?? null,
    skillId: initialData.skillId,
    authorId: initialData.authorId,
    author: initialData.author,
    isSynced: initialData.isSynced,
    hasPublicCache: initialData.hasPublicCache,
    visibility: initialData.visibility,
    password: initialData.password,
    passwordChannel: initialData.passwordChannel,
    passwordHint: initialData.passwordHint,
  }));

  // A server refetch may acknowledge an older save while local tag edits continue.
  const localTagsEdited = useRef(false);
  const previousLocalTags = useRef([...post.tagIds].sort().join(","));
  const currentLocalTags = [...post.tagIds].sort().join(",");
  if (previousLocalTags.current !== currentLocalTags) {
    localTagsEdited.current = true;
    previousLocalTags.current = currentLocalTags;
  }
  const currentServerTags = [...initialData.tagIds].sort().join(",");
  const serverTagIdsRef = useRef(initialData.tagIds);
  serverTagIdsRef.current = initialData.tagIds;
  useEffect(() => {
    setPost((current) => {
      const tagIds = localTagsEdited.current
        ? current.tagIds
        : serverTagIdsRef.current;
      if (!localTagsEdited.current)
        previousLocalTags.current = [...tagIds].sort().join(",");
      if (
        tagIds === current.tagIds &&
        current.isSynced === initialData.isSynced
      ) {
        return current;
      }
      return { ...current, tagIds, isSynced: initialData.isSynced };
    });
  }, [currentServerTags, initialData.isSynced]);

  const [editorInstance, setEditorInstance] = useState<TiptapEditor | null>(
    null,
  );
  const [editorRenderKey, setEditorRenderKey] = useState(
    `editor:${initialData.id}`,
  );
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isAiOpen, setIsAiOpen] = useState(false);

  const [editorMode, setEditorMode] = useState<EditorMode>("wysiwyg");
  const [markdownSource, setMarkdownSource] = useState("");
  const [isConverting, setIsConverting] = useState(false);
  const markdownSourceRef = useRef("");
  const convertedSourceRef = useRef("");
  const markdownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Fetch all tags for AI context and matching
  const { data: allTags = [] } = useQuery(tagsAdminQueryOptions());

  // Auto-save hook
  const useAutoSaveReturn = useAutoSave({
    post,
    onSave,
    setPost,
  });

  const {
    saveStatus,
    lastSaved,
    error: saveError,
    setError,
    markSaved,
    flushSave,
  } = useAutoSaveReturn;

  const { proceed, reset, status } = useBlocker({
    shouldBlockFn: () =>
      useAutoSaveReturn.isDirty ||
      saveStatus === "SAVING" ||
      markdownSourceRef.current !== convertedSourceRef.current,
    withResolver: true,
  });

  // Post actions hook
  const {
    isGeneratingSlug,
    isCalculatingReadTime,
    isGeneratingSummary,
    handleGenerateSlug,
    handleCalculateReadTime,
    handleGenerateSummary,
    handleProcessData,
    processState,
    isGeneratingTags,
    handleGenerateTags,
    isDirty: isPostDirty,
    contentStats,
  } = usePostActions({
    postId: initialData.id,
    post,
    initialData,
    setPost,
    setError,
    allTags,
    saveBeforePublish: async () => {
      await flushMarkdown();
      return flushSave();
    },
  });

  const handleContentChange = useCallback((json: JSONContent) => {
    setPost((prev) => ({ ...prev, contentJson: json }));
  }, []);

  const handlePostChange = useCallback((updates: Partial<PostEditorData>) => {
    setPost((prev) => ({
      ...prev,
      ...updates,
      ...(updates.status === "published" &&
      !prev.publishedAt &&
      !updates.publishedAt
        ? { publishedAt: new Date() }
        : {}),
    }));
  }, []);

  const [isGeneratingPassword, setIsGeneratingPassword] = useState(false);
  const handleGeneratePassword = useCallback(() => {
    setIsGeneratingPassword(true);
    void generateStrongPassword(24)
      .then((password) => handlePostChange({ password }))
      .finally(() => setIsGeneratingPassword(false));
  }, [handlePostChange]);

  const scheduleMarkdownConversion = useCallback(
    (source: string) => {
      if (markdownTimerRef.current) {
        clearTimeout(markdownTimerRef.current);
      }
      setIsConverting(true);
      markdownTimerRef.current = setTimeout(() => {
        void markdownToJsonContent(source)
          .then((json) => {
            if (markdownSourceRef.current !== source) return;
            convertedSourceRef.current = source;
            handleContentChange(json);
          })
          .catch(() => {})
          .finally(() => {
            if (markdownSourceRef.current === source) {
              setIsConverting(false);
            }
          });
      }, 500);
    },
    [handleContentChange],
  );

  const handleMarkdownChange = useCallback(
    (source: string) => {
      markdownSourceRef.current = source;
      setMarkdownSource(source);
      scheduleMarkdownConversion(source);
    },
    [scheduleMarkdownConversion],
  );

  const flushMarkdown = useCallback(async () => {
    if (markdownTimerRef.current) {
      clearTimeout(markdownTimerRef.current);
      markdownTimerRef.current = null;
    }
    try {
      while (markdownSourceRef.current !== convertedSourceRef.current) {
        const source = markdownSourceRef.current;
        const json = await markdownToJsonContent(source);
        if (markdownSourceRef.current !== source) continue;
        convertedSourceRef.current = source;
        flushSync(() => handleContentChange(json));
      }
      if (markdownTimerRef.current) {
        clearTimeout(markdownTimerRef.current);
        markdownTimerRef.current = null;
      }
    } finally {
      setIsConverting(false);
    }
  }, [handleContentChange]);

  const handleModeChange = useCallback(
    async (mode: EditorMode) => {
      if (mode === editorMode) return;

      if (editorMode === "markdown") {
        await flushMarkdown();
        if (mode === "wysiwyg") {
          setEditorRenderKey(`editor:${initialData.id}:${Date.now()}`);
        }
      } else if (mode === "markdown") {
        const source = jsonContentToMarkdown(
          post.contentJson ?? { type: "doc" },
        );
        markdownSourceRef.current = source;
        convertedSourceRef.current = source;
        setMarkdownSource(source);
      }

      setEditorMode(mode);
    },
    [editorMode, flushMarkdown, initialData.id, post.contentJson],
  );

  const handleAiInsertFallback = useCallback(
    (generated: { markdown: string; content: JSONContent }) => {
      if (editorMode === "markdown") {
        const base = markdownSourceRef.current.trimEnd();
        const inserted = base
          ? `${base}\n\n${generated.markdown.trim()}`
          : generated.markdown.trim();
        markdownSourceRef.current = inserted;
        setMarkdownSource(inserted);
        scheduleMarkdownConversion(inserted);
        return;
      }
      handleContentChange(generated.content);
      setEditorRenderKey(`editor:${initialData.id}:${Date.now()}`);
      setEditorMode("wysiwyg");
    },
    [
      editorMode,
      handleContentChange,
      initialData.id,
      scheduleMarkdownConversion,
    ],
  );

  useEffect(() => {
    return () => {
      if (markdownTimerRef.current) {
        clearTimeout(markdownTimerRef.current);
      }
    };
  }, []);

  const resetMarkdownSource = useCallback(
    (contentJson: PostEditorData["contentJson"]) => {
      if (markdownTimerRef.current) {
        clearTimeout(markdownTimerRef.current);
        markdownTimerRef.current = null;
      }
      const source = jsonContentToMarkdown(contentJson ?? { type: "doc" });
      markdownSourceRef.current = source;
      convertedSourceRef.current = source;
      setMarkdownSource(source);
      setIsConverting(false);
    },
    [],
  );

  const handleRestoreApplied = useCallback(
    ({
      snapshot,
      saveToken,
    }: {
      snapshot: PostRevisionSnapshot;
      saveToken?: string;
    }) => {
      const hasPublicCache = post.hasPublicCache;
      const restoredPost: PostEditorData = {
        saveToken: saveToken ?? post.saveToken,
        title: snapshot.title,
        summary: snapshot.summary ?? "",
        slug: snapshot.slug,
        status: snapshot.status,
        readTimeInMinutes: snapshot.readTimeInMinutes,
        contentJson: snapshot.contentJson,
        publishedAt: snapshot.publishedAt
          ? new Date(snapshot.publishedAt)
          : null,
        pinnedAt: post.pinnedAt,
        tagIds: snapshot.tagIds,
        categoryId: snapshot.categoryId ?? null,
        skillId: post.skillId,
        authorId: post.authorId,
        author: post.author,
        isSynced: snapshot.status === "draft" ? !hasPublicCache : false,
        hasPublicCache,
        visibility: post.visibility,
        password: post.password,
        passwordChannel: post.passwordChannel,
        passwordHint: post.passwordHint,
      };

      setPost(restoredPost);
      if (editorMode === "markdown") {
        resetMarkdownSource(restoredPost.contentJson);
      }
      setEditorRenderKey(`editor:${initialData.id}:${Date.now()}`);
      markSaved(restoredPost);
    },
    [editorMode, initialData.id, markSaved, post, resetMarkdownSource],
  );

  const currentSnapshot = useMemo<PostRevisionSnapshot>(
    () => ({
      title: post.title,
      summary: post.summary.trim() || null,
      slug: post.slug,
      status: post.status,
      publishedAt: post.publishedAt ? post.publishedAt.toISOString() : null,
      readTimeInMinutes: post.readTimeInMinutes,
      contentJson: post.contentJson,
      tagIds: [...new Set(post.tagIds)].sort((a, b) => a - b),
      categoryId: post.categoryId ?? null,
    }),
    [
      post.contentJson,
      post.publishedAt,
      post.readTimeInMinutes,
      post.slug,
      post.status,
      post.summary,
      post.tagIds,
      post.categoryId,
      post.title,
    ],
  );

  if (isFlare) {
    return (
      <div className="flare-post-editor min-w-0 space-y-4">
        <ConfirmationModal
          isOpen={status === "blocked"}
          onClose={() => reset?.()}
          onConfirm={() => proceed?.()}
          title={m.editor_leave_title()}
          message={m.editor_leave_message()}
          confirmLabel={m.editor_leave_confirm()}
        />
        <PostEditorHeader
          post={post}
          saveStatus={saveStatus}
          processState={processState}
          isPostDirty={isPostDirty}
          onPreview={() => {
            if (post.slug)
              window.open(
                `/post/${encodeURIComponent(post.slug)}`,
                "_blank",
                "noopener,noreferrer",
              );
          }}
          onProcess={handleProcessData}
          onSave={() => {
            void (async () => {
              try {
                await flushMarkdown();
                await flushSave();
              } catch (error) {
                setError(
                  error instanceof Error &&
                    error.message.includes("POST_SAVE_CONFLICT")
                    ? "POST_SAVE_CONFLICT"
                    : "AUTO_SAVE_FAILED",
                );
              }
            })();
          }}
          isSaveDirty={
            useAutoSaveReturn.isDirty || isConverting || saveStatus === "ERROR"
          }
          onOpenAi={() => setIsAiOpen(true)}
        />
        {saveError === "POST_SAVE_CONFLICT" ? (
          <p
            role="alert"
            className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
          >
            {m.editor_action_post_state_changed()}
          </p>
        ) : null}
        <AiArticlePanel
          editor={editorMode === "wysiwyg" ? editorInstance : null}
          open={isAiOpen}
          onClose={() => setIsAiOpen(false)}
          onApplyTitle={(title) => handlePostChange({ title })}
          onInsertFallback={handleAiInsertFallback}
        />
        <PostEditorHistoryPanel
          postId={initialData.id}
          isOpen={isHistoryOpen}
          onClose={() => setIsHistoryOpen(false)}
          expectedSaveToken={post.saveToken}
          currentSnapshot={currentSnapshot}
          allTags={allTags}
          onRestoreApplied={handleRestoreApplied}
        />
        <details className="flare-editor-metadata rounded-2xl border border-border/60 bg-card">
          <summary>
            <div className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">
                {m.editor_metadata_title()}
              </span>
              <span className="block text-xs text-muted-foreground">
                {m.editor_metadata_desc()}
              </span>
            </div>
            <span className="shrink-0 rounded-full bg-muted px-2 py-1 text-xs">
              {post.visibility === "private"
                ? m.editor_visibility_private()
                : post.visibility === "password"
                  ? m.editor_visibility_password()
                  : m.editor_visibility_public()}
            </span>
            <ChevronDown size={16} className="shrink-0 text-muted-foreground" />
          </summary>
          <div className="p-4 sm:p-5">
            <div className="mb-5 max-w-sm">
              <CategorySelect
                value={post.categoryId ?? null}
                onChange={(categoryId) => handlePostChange({ categoryId })}
                canCreate={canEditAuthor}
              />
            </div>
            <PostEditorMetadata
              editorSessionKey={initialData.id}
              post={post}
              isGeneratingSlug={isGeneratingSlug}
              isCalculatingReadTime={isCalculatingReadTime}
              isGeneratingSummary={isGeneratingSummary}
              isGeneratingTags={isGeneratingTags}
              isGeneratingPassword={isGeneratingPassword}
              canEditAuthor={canEditAuthor}
              authorCandidates={authorCandidates}
              onPostChange={handlePostChange}
              onGenerateSlug={handleGenerateSlug}
              onCalculateReadTime={handleCalculateReadTime}
              onGenerateSummary={handleGenerateSummary}
              onGenerateTags={handleGenerateTags}
              onGeneratePassword={handleGeneratePassword}
            />
          </div>
        </details>
        <div className="grid min-w-0 gap-5 min-[1600px]:grid-cols-[minmax(0,1fr)_14rem]">
          <FlareAdminPanel className="flare-editor-paper min-w-0">
            <label className="mb-6 block">
              <span className="sr-only">{m.editor_title_placeholder()}</span>
              <TextareaAutosize
                value={post.title}
                onChange={(event) =>
                  handlePostChange({ title: event.target.value })
                }
                minRows={1}
                placeholder={m.editor_title_placeholder()}
                className="flare-editor-title"
              />
            </label>
            <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-border/50 pb-3">
              {(
                [
                  { key: "wysiwyg", label: m.editor_mode_wysiwyg() },
                  { key: "markdown", label: m.editor_mode_markdown() },
                  { key: "preview", label: m.editor_mode_preview() },
                ] as const
              ).map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={editorMode === key}
                  onClick={() => void handleModeChange(key)}
                  className={`rounded-xl px-3 py-2 text-sm ${editorMode === key ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}
                >
                  {label}
                </button>
              ))}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setIsHistoryOpen(true)}
                className="ml-auto"
              >
                <History size={15} />
                {m.editor_history_open()}
              </Button>
              {isConverting ? (
                <span role="status" className="text-xs text-muted-foreground">
                  {m.editor_markdown_converting()}
                </span>
              ) : null}
            </div>
            <div className="min-h-[60vh]">
              {editorMode === "wysiwyg" ? (
                <Editor
                  key={editorRenderKey}
                  extensions={extensions}
                  content={post.contentJson ?? ""}
                  onChange={handleContentChange}
                  onCreated={setEditorInstance}
                />
              ) : editorMode === "markdown" ? (
                <textarea
                  aria-label={m.editor_mode_markdown()}
                  value={markdownSource}
                  onChange={(event) => handleMarkdownChange(event.target.value)}
                  placeholder={m.editor_markdown_placeholder()}
                  spellCheck={false}
                  className="min-h-[60vh] w-full resize-y rounded-xl border border-border bg-background p-4 font-mono text-sm leading-7"
                />
              ) : (
                <div className="flare-md">
                  <ContentRenderer content={post.contentJson} />
                </div>
              )}
            </div>
          </FlareAdminPanel>
          <aside className="min-w-0 self-start xl:sticky xl:top-4">
            {editorMode === "wysiwyg" && editorInstance ? (
              <FlareAdminPanel>
                <EditorTableOfContents editor={editorInstance} />
              </FlareAdminPanel>
            ) : null}
          </aside>
        </div>
        <PostEditorStatusBar
          chars={contentStats.chars}
          words={contentStats.words}
          saveStatus={saveStatus}
          lastSaved={lastSaved}
        />
      </div>
    );
  }

  if (isFuwari) {
    return (
      <div className="flex flex-col gap-4 pb-8 min-w-0 max-w-full">
        <ConfirmationModal
          isOpen={status === "blocked"}
          onClose={() => reset?.()}
          onConfirm={() => proceed?.()}
          title={m.editor_leave_title()}
          message={m.editor_leave_message()}
          confirmLabel={m.editor_leave_confirm()}
        />

        <PostEditorHeader
          post={post}
          saveStatus={saveStatus}
          processState={processState}
          isPostDirty={isPostDirty}
          onPreview={() => {
            if (post.slug)
              window.open(`/post/${encodeURIComponent(post.slug)}`, "_blank");
          }}
          onProcess={handleProcessData}
          onOpenAi={() => setIsAiOpen(true)}
        />

        <AiArticlePanel
          editor={editorMode === "wysiwyg" ? editorInstance : null}
          open={isAiOpen}
          onClose={() => setIsAiOpen(false)}
          onApplyTitle={(title) => handlePostChange({ title })}
          onInsertFallback={handleAiInsertFallback}
        />

        <PostEditorHistoryPanel
          postId={initialData.id}
          isOpen={isHistoryOpen}
          onClose={() => setIsHistoryOpen(false)}
          expectedSaveToken={post.saveToken}
          currentSnapshot={currentSnapshot}
          allTags={allTags}
          onRestoreApplied={handleRestoreApplied}
        />

        {/* Main Content Area */}
        <div
          className="grid grid-cols-1 xl:grid-cols-[1fr_260px] gap-4 items-start fuwari-onload-animation min-w-0 w-full"
          style={{ animationDelay: "120ms" }}
        >
          <div className="min-w-0 flex flex-col gap-4">
            {/* Mobile history trigger */}
            <div className="flex justify-end xl:hidden -my-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsHistoryOpen(true)}
                className="gap-2"
              >
                <History size={14} strokeWidth={1.5} />
                {m.editor_history_open()}
              </Button>
            </div>

            <PostEditorMetadata
              editorSessionKey={initialData.id}
              post={post}
              isGeneratingSlug={isGeneratingSlug}
              isCalculatingReadTime={isCalculatingReadTime}
              isGeneratingSummary={isGeneratingSummary}
              isGeneratingTags={isGeneratingTags}
              isGeneratingPassword={isGeneratingPassword}
              canEditAuthor={canEditAuthor}
              authorCandidates={authorCandidates}
              onPostChange={handlePostChange}
              onGenerateSlug={handleGenerateSlug}
              onCalculateReadTime={handleCalculateReadTime}
              onGenerateSummary={handleGenerateSummary}
              onGenerateTags={handleGenerateTags}
              onGeneratePassword={handleGeneratePassword}
            />

            {/* Editor card */}
            <div className="fuwari-card-base p-4 sm:p-5 md:p-6">
              {/* Mode switcher */}
              <div className="mb-4 flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { key: "wysiwyg", label: m.editor_mode_wysiwyg() },
                    { key: "markdown", label: m.editor_mode_markdown() },
                    { key: "preview", label: m.editor_mode_preview() },
                  ] as const
                ).map(({ key, label }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => void handleModeChange(key)}
                    className={cn(
                      "h-9 px-3 rounded-xl text-sm font-medium transition-colors active:scale-95",
                      editorMode === key
                        ? "bg-(--fuwari-primary)/10 text-(--fuwari-primary)"
                        : "fuwari-btn-regular fuwari-text-75 hover:text-(--fuwari-primary)",
                    )}
                  >
                    {label}
                  </button>
                ))}
                {isConverting && (
                  <span className="ml-auto flex items-center gap-2 text-xs sm:text-sm fuwari-text-50">
                    <Loader2 size={14} className="animate-spin" />
                    {m.editor_markdown_converting()}
                  </span>
                )}
              </div>

              {/* Editor Area */}
              <div className="min-h-[60vh]">
                {editorMode === "wysiwyg" && (
                  <Editor
                    key={editorRenderKey}
                    extensions={extensions}
                    content={post.contentJson ?? ""}
                    onChange={handleContentChange}
                    onCreated={setEditorInstance}
                  />
                )}

                {editorMode === "markdown" && (
                  <textarea
                    value={markdownSource}
                    onChange={(e) => handleMarkdownChange(e.target.value)}
                    placeholder={m.editor_markdown_placeholder()}
                    spellCheck={false}
                    className="w-full min-h-[60vh] resize-y whitespace-pre-wrap rounded-xl border border-(--fuwari-input-border) bg-(--fuwari-input-bg) px-4 py-4 font-mono text-sm leading-6 fuwari-text-90 focus-visible:border-(--fuwari-primary)/50 focus-visible:outline-none"
                  />
                )}

                {editorMode === "preview" && (
                  <div className="min-h-[60vh] rounded-xl border border-(--fuwari-input-border) px-6 py-6 bg-transparent">
                    <ContentRenderer content={post.contentJson} />
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Sidebar */}
          <aside className="hidden xl:flex flex-col gap-4 sticky top-4">
            <button
              type="button"
              onClick={() => setIsHistoryOpen(true)}
              className="fuwari-card-base p-4 sm:p-5 w-full flex items-center justify-between text-left transition-colors hover:bg-(--fuwari-btn-plain-bg-hover)"
            >
              <div>
                <p className="text-sm fuwari-text-50">
                  {m.editor_history_eyebrow()}
                </p>
                <p className="mt-1 text-base font-bold fuwari-text-90">
                  {m.editor_history_title()}
                </p>
              </div>
              {saveStatus === "SAVING" ? (
                <Loader2 size={16} className="animate-spin fuwari-text-50" />
              ) : (
                <History
                  size={16}
                  strokeWidth={1.5}
                  className="fuwari-text-50"
                />
              )}
            </button>

            {editorMode === "wysiwyg" && editorInstance && (
              <EditorTableOfContents editor={editorInstance} />
            )}
          </aside>
        </div>

        <PostEditorStatusBar
          chars={contentStats.chars}
          words={contentStats.words}
          saveStatus={saveStatus}
          lastSaved={lastSaved}
        />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-80 flex flex-col bg-background overflow-hidden">
      <ConfirmationModal
        isOpen={status === "blocked"}
        onClose={() => reset?.()}
        onConfirm={() => proceed?.()}
        title={m.editor_leave_title()}
        message={m.editor_leave_message()}
        confirmLabel={m.editor_leave_confirm()}
      />

      <PostEditorHeader
        post={post}
        saveStatus={saveStatus}
        processState={processState}
        isPostDirty={isPostDirty}
        onPreview={() => {
          if (post.slug)
            window.open(`/post/${encodeURIComponent(post.slug)}`, "_blank");
        }}
        onProcess={handleProcessData}
        onOpenAi={() => setIsAiOpen(true)}
      />

      <AiArticlePanel
        editor={editorMode === "wysiwyg" ? editorInstance : null}
        open={isAiOpen}
        onClose={() => setIsAiOpen(false)}
        onApplyTitle={(title) => handlePostChange({ title })}
        onInsertFallback={handleAiInsertFallback}
      />

      <PostEditorHistoryPanel
        postId={initialData.id}
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        expectedSaveToken={post.saveToken}
        currentSnapshot={currentSnapshot}
        allTags={allTags}
        onRestoreApplied={handleRestoreApplied}
      />

      {/* Main Content Area (Only this scrolls) */}
      <div
        id="post-editor-scroll-container"
        className="flex-1 overflow-y-auto custom-scrollbar relative scroll-smooth animate-in fade-in slide-in-from-bottom-4 duration-1000 fill-mode-both delay-100"
      >
        <div className="w-full mx-auto py-20 px-6 md:px-12 grid grid-cols-1 xl:grid-cols-[1fr_240px] 2xl:grid-cols-[1fr_56rem_1fr] gap-12 items-start">
          <div className="hidden 2xl:block" />
          <div className="min-w-0 w-full max-w-4xl mx-auto 2xl:mx-0">
            <div className="mb-6 flex justify-end xl:hidden">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsHistoryOpen(true)}
                className="rounded-none text-[10px] font-mono uppercase tracking-[0.18em]"
              >
                <History size={14} />
                <span className="ml-2">{m.editor_history_open()}</span>
              </Button>
            </div>

            <PostEditorMetadata
              editorSessionKey={initialData.id}
              post={post}
              isGeneratingSlug={isGeneratingSlug}
              isCalculatingReadTime={isCalculatingReadTime}
              isGeneratingSummary={isGeneratingSummary}
              isGeneratingTags={isGeneratingTags}
              isGeneratingPassword={isGeneratingPassword}
              canEditAuthor={canEditAuthor}
              authorCandidates={authorCandidates}
              onPostChange={handlePostChange}
              onGenerateSlug={handleGenerateSlug}
              onCalculateReadTime={handleCalculateReadTime}
              onGenerateSummary={handleGenerateSummary}
              onGenerateTags={handleGenerateTags}
              onGeneratePassword={handleGeneratePassword}
            />

            {/* Mode switcher */}
            <div className="mb-4 flex items-center gap-1 border-b border-border/20 pb-4">
              {(
                [
                  { key: "wysiwyg", label: m.editor_mode_wysiwyg() },
                  { key: "markdown", label: m.editor_mode_markdown() },
                  { key: "preview", label: m.editor_mode_preview() },
                ] as const
              ).map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => void handleModeChange(key)}
                  className={cn(
                    "px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] transition-colors",
                    editorMode === key
                      ? "bg-foreground text-background"
                      : "text-muted-foreground hover:bg-muted/30 hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
              {isConverting && (
                <span className="ml-auto flex items-center gap-2 font-mono text-[10px] text-muted-foreground">
                  <Loader2 size={12} className="animate-spin" />
                  {m.editor_markdown_converting()}
                </span>
              )}
            </div>

            {/* Editor Area */}
            <div className="min-h-[60vh] pb-32">
              {editorMode === "wysiwyg" && (
                <Editor
                  key={editorRenderKey}
                  extensions={extensions}
                  content={post.contentJson ?? ""}
                  onChange={handleContentChange}
                  onCreated={setEditorInstance}
                />
              )}

              {editorMode === "markdown" && (
                <textarea
                  value={markdownSource}
                  onChange={(e) => handleMarkdownChange(e.target.value)}
                  placeholder={m.editor_markdown_placeholder()}
                  spellCheck={false}
                  className="w-full min-h-[60vh] resize-y whitespace-pre-wrap border border-border/30 bg-muted/5 px-4 py-4 font-mono text-sm leading-6 text-foreground/90 transition-all focus-visible:border-border/60 focus-visible:ring-1 focus-visible:ring-foreground/10 focus-visible:outline-none"
                />
              )}

              {editorMode === "preview" && (
                <div className="min-h-[60vh] border border-border/20 bg-muted/5 px-6 py-6">
                  <ContentRenderer content={post.contentJson} />
                </div>
              )}
            </div>
          </div>

          {/* Sidebar */}
          <aside className="hidden xl:block sticky top-20 h-full max-h-[calc(100vh-10rem)] w-60">
            <div className="space-y-6">
              <button
                type="button"
                onClick={() => setIsHistoryOpen(true)}
                className="flex w-full items-center justify-between border border-border/30 px-4 py-3 text-left transition-colors hover:border-foreground/20 hover:bg-muted/30"
              >
                <div>
                  <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-muted-foreground/55">
                    {m.editor_history_eyebrow()}
                  </p>
                  <p className="mt-2 text-sm font-medium text-foreground">
                    {m.editor_history_title()}
                  </p>
                </div>
                {saveStatus === "SAVING" ? (
                  <Loader2
                    size={14}
                    className="animate-spin text-muted-foreground"
                  />
                ) : (
                  <History size={16} className="text-muted-foreground" />
                )}
              </button>

              {editorMode === "wysiwyg" && editorInstance && (
                <EditorTableOfContents editor={editorInstance} />
              )}
            </div>
          </aside>
        </div>
      </div>

      <PostEditorStatusBar
        chars={contentStats.chars}
        words={contentStats.words}
        saveStatus={saveStatus}
        lastSaved={lastSaved}
      />
    </div>
  );
}
