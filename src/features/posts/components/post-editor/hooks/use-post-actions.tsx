import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Radio } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  generateSlugFn,
  previewSummaryFn,
  startPostProcessWorkflowFn,
} from "@/features/posts/api/posts.admin.api";
import type { PostEditorData } from "@/features/posts/components/post-editor/types";
import { convertToPlainText, slugify } from "@/features/posts/utils/content";
import { createTagFn, generateTagsFn } from "@/features/tags/api/tags.api";
import { TAGS_KEYS } from "@/features/tags/queries";
import type { Tag } from "@/features/tags/tags.schema";
import { useDebounce } from "@/hooks/use-debounce";
import { toLocalDateString } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import {
  arePostEditorSnapshotsEqual,
  toPostEditorSnapshot,
} from "../post-editor-save-state";

interface UsePostActionsOptions {
  postId: number;
  post: PostEditorData;
  initialData: PostEditorData;
  setPost: React.Dispatch<React.SetStateAction<PostEditorData>>;
  setError: (error: string | null) => void;
  allTags: Array<Tag>;
  saveBeforePublish: () => Promise<PostEditorData>;
}

export function usePostActions({
  postId,
  post,
  initialData,
  setPost,
  setError,
  allTags,
  saveBeforePublish,
}: UsePostActionsOptions) {
  const queryClient = useQueryClient();

  const contentStats = useMemo(() => {
    const text = convertToPlainText(post.contentJson);
    const chars = text.replace(/\n/g, "").length;
    const cjkChars = (
      text.match(
        /[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u309F\u30A0-\u30FF\uAC00-\uD7AF]/g,
      ) || []
    ).length;
    const textWithoutCjk = text.replace(
      /[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u309F\u30A0-\u30FF\uAC00-\uD7AF]/g,
      " ",
    );
    const englishWords = textWithoutCjk.split(/\s+/).filter(Boolean).length;
    return { chars, words: cjkChars + englishWords, cjkChars, englishWords };
  }, [post.contentJson]);

  // Calculation is synchronous; retain the presentation contract without a timer.
  const isCalculatingReadTime = false;
  const [isGeneratingSummary, setIsGeneratingSummary] = useState(false);
  const [isGeneratingTags, setIsGeneratingTags] = useState(false);
  const [processState, setProcessState] = useState<
    "IDLE" | "PROCESSING" | "SUCCESS"
  >("IDLE");
  // kvSnapshot tracks what is currently in the public KV storage.
  // It is only updated on initial load or after a successful manual publish/sync.
  const [kvSnapshot, setKvSnapshot] = useState<PostEditorData>(initialData);
  const [sessionSynced, setSessionSynced] = useState(false);

  // Sync state when initialData changes ONLY IF we haven't synced to KV yet
  // but wait, if the post was already published and we just loaded it,
  // initialData is our best guess for what's in KV.
  const [hasInitializedSnapshot, setHasInitializedSnapshot] = useState(false);
  useEffect(() => {
    if (!hasInitializedSnapshot) {
      setKvSnapshot(initialData);
      setHasInitializedSnapshot(true);
    }
  }, [initialData, hasInitializedSnapshot]);

  // Compare current post to kvSnapshot to determine if KV needs an update.
  // This is INDEPENDENT of the auto-save state.
  const isDirty = useMemo(() => {
    if (!initialData.isSynced && !sessionSynced) return true;
    return !arePostEditorSnapshotsEqual(
      toPostEditorSnapshot(kvSnapshot),
      toPostEditorSnapshot(post),
    );
  }, [post, kvSnapshot, initialData.isSynced, sessionSynced]);

  const [isGeneratingSlug, setIsGeneratingSlug] = useState(false);
  // Revisions include manual edits even if a later value returns to its original text.
  const generationRef = useRef({
    postId,
    session: 0,
    initialTitle: initialData.title,
    initialContent: initialData.contentJson,
    titleReady: true,
    contentReady: true,
    title: post.title,
    content: post.contentJson,
    slug: post.slug,
    summary: post.summary,
    tagSelection: JSON.stringify(post.tagIds),
    readTimeInMinutes: post.readTimeInMinutes,
    titleRevision: 0,
    contentRevision: 0,
    slugRevision: 0,
    summaryRevision: 0,
    tagSelectionRevision: 0,
    readTimeRevision: 0,
    contentReadTimeRevision: 0,
    titleSlugRevision: 0,
  });
  const generation = generationRef.current;
  const tagSelection = JSON.stringify(post.tagIds);
  if (generation.postId !== postId) {
    generation.postId = postId;
    generation.session += 1;
    generation.initialTitle = initialData.title;
    generation.initialContent = initialData.contentJson;
    generation.titleReady = false;
    generation.contentReady = false;
  }
  if (generation.title !== post.title) {
    generation.titleRevision += 1;
    generation.titleSlugRevision = generation.slugRevision;
  }
  if (generation.content !== post.contentJson) {
    generation.contentRevision += 1;
    generation.contentReadTimeRevision = generation.readTimeRevision;
  }
  if (generation.slug !== post.slug) generation.slugRevision += 1;
  if (generation.summary !== post.summary) generation.summaryRevision += 1;
  if (generation.tagSelection !== tagSelection)
    generation.tagSelectionRevision += 1;
  if (generation.readTimeInMinutes !== post.readTimeInMinutes)
    generation.readTimeRevision += 1;
  Object.assign(generation, {
    title: post.title,
    content: post.contentJson,
    slug: post.slug,
    summary: post.summary,
    tagSelection,
    readTimeInMinutes: post.readTimeInMinutes,
  });
  type GenerationRequest = {
    postId: number;
    session: number;
    sourceRevision: number;
    targetRevision: number;
    title: string;
    contentJson: PostEditorData["contentJson"];
    slug: string;
    summary: string;
    mode: "manual" | "auto";
  };
  type TagsGenerationRequest = {
    postId: number;
    session: number;
    titleRevision: number;
    summaryRevision: number;
    contentRevision: number;
    tagSelectionRevision: number;
    title: string;
    summary: string;
    contentJson: PostEditorData["contentJson"];
    tagSelection: string;
    tagIds: Array<number>;
    allTags: Array<Tag>;
  };
  const slugRequestRef = useRef<GenerationRequest | null>(null);
  const summaryRequestRef = useRef<GenerationRequest | null>(null);
  const tagsRequestRef = useRef<TagsGenerationRequest | null>(null);
  const canApplyTagsGeneration = (request: TagsGenerationRequest) => {
    const current = generationRef.current;
    return (
      current.postId === request.postId &&
      current.session === request.session &&
      current.titleRevision === request.titleRevision &&
      current.summaryRevision === request.summaryRevision &&
      current.contentRevision === request.contentRevision &&
      current.tagSelectionRevision === request.tagSelectionRevision &&
      current.title === request.title &&
      current.summary === request.summary &&
      current.content === request.contentJson &&
      current.tagSelection === request.tagSelection
    );
  };
  const canApplyGeneration = (
    request: GenerationRequest,
    field: "slug" | "summary",
  ) => {
    const current = generationRef.current;
    return (
      current.postId === request.postId &&
      current.session === request.session &&
      (field === "slug"
        ? current.titleRevision === request.sourceRevision &&
          current.slugRevision === request.targetRevision
        : current.contentRevision === request.sourceRevision &&
          current.summaryRevision === request.targetRevision)
    );
  };
  const createGenerationRequest = (
    field: "slug" | "summary",
    mode: "manual" | "auto",
  ): GenerationRequest => ({
    postId,
    session: generationRef.current.session,
    sourceRevision:
      field === "slug"
        ? generationRef.current.titleRevision
        : generationRef.current.contentRevision,
    targetRevision:
      field === "slug"
        ? generationRef.current.slugRevision
        : generationRef.current.summaryRevision,
    title: post.title,
    contentJson: post.contentJson,
    slug: post.slug,
    summary: post.summary,
    mode,
  });
  useEffect(
    () => () => {
      generationRef.current.session += 1;
      slugRequestRef.current = null;
      summaryRequestRef.current = null;
      tagsRequestRef.current = null;
    },
    [],
  );
  // Track previous values to detect actual changes & skip first mount
  const prevTitleRef = useRef(post.title);
  const prevContentRef = useRef(post.contentJson);
  const isFirstTitleMount = useRef(true);
  const isFirstContentMount = useRef(true);

  // Debounced values
  const debouncedTitle = useDebounce(post.title, 500);
  const debouncedContentJson = useDebounce(post.contentJson, 500);

  const processingRef = useRef(false);
  const processDataMutation = useMutation({
    mutationFn: async () => {
      const savedPost = await saveBeforePublish();
      const result = await startPostProcessWorkflowFn({
        data: {
          id: postId,
          saveToken: savedPost.saveToken,
          status: savedPost.status,
          clientToday: toLocalDateString(new Date()),
        },
      });
      if (result.error) throw new Error(result.error.reason);
      const committed = { ...savedPost, saveToken: result.data.saveToken };
      setPost((current) =>
        current.saveToken === savedPost.saveToken
          ? { ...current, saveToken: committed.saveToken }
          : current,
      );
      return committed;
    },
    onSuccess: (savedPost) => {
      // Feedback: Notify user task is running
      toast(m.editor_action_publish_start(), {
        description: m.editor_action_publish_desc(),
        icon: <Radio className="animate-pulse text-foreground" />,
        className:
          "bg-background/95 backdrop-blur-2xl border border-border rounded-sm",
      });

      setProcessState("SUCCESS");

      // Update the KV snapshot to match what we just published.
      // This effectively 'resets' the isDirty state for the sync UI.
      setSessionSynced(true);
      setKvSnapshot(savedPost);

      // Reset after cooldown
      setTimeout(() => {
        processingRef.current = false;
        setProcessState("IDLE");
      }, 3000);
    },
    onSettled: (_data, error) => {
      if (!error) return;
      processingRef.current = false;
      setProcessState("IDLE");
    },
  });

  const handleProcessData = () => {
    if (processingRef.current || processState !== "IDLE") return;
    processingRef.current = true;
    setProcessState("PROCESSING");
    processDataMutation.mutate();
  };

  // Requests carry their own source and target snapshots, including the fallback path.
  const slugMutation = useMutation({
    mutationFn: (request: GenerationRequest) =>
      generateSlugFn({
        data: { title: request.title, excludeId: request.postId },
      }),
    onSuccess: (result, request) => {
      if (!canApplyGeneration(request, "slug")) return;
      setPost((prev) =>
        canApplyGeneration(request, "slug") &&
        prev.title === request.title &&
        prev.slug === request.slug
          ? { ...prev, slug: result.slug }
          : prev,
      );
      if (request.mode === "manual") {
        toast.success(m.editor_action_slug_set(), {
          description: m.editor_action_slug_set_desc({ slug: result.slug }),
        });
      }
    },
    onError: (error, request) => {
      if (!canApplyGeneration(request, "slug")) return;
      console.error("Slug generation failed:", error);
      setError(m.editor_action_slug_error());
      const fallbackSlug = slugify(request.title) || "untitled-log";
      setPost((prev) =>
        canApplyGeneration(request, "slug") &&
        prev.title === request.title &&
        prev.slug === request.slug
          ? { ...prev, slug: fallbackSlug }
          : prev,
      );
    },
    onSettled: (_data, _error, request) => {
      if (slugRequestRef.current !== request) return;
      slugRequestRef.current = null;
      setIsGeneratingSlug(false);
    },
  });

  const previewSummaryMutation = useMutation({
    mutationFn: (request: GenerationRequest) =>
      previewSummaryFn({ data: { contentJson: request.contentJson } }),
    onSuccess: (result, request) => {
      if (!canApplyGeneration(request, "summary")) return;
      setPost((prev) =>
        canApplyGeneration(request, "summary") &&
        prev.contentJson === request.contentJson &&
        prev.summary === request.summary
          ? { ...prev, summary: result.summary }
          : prev,
      );
    },
    onSettled: (_data, _error, request) => {
      if (summaryRequestRef.current !== request) return;
      summaryRequestRef.current = null;
      setIsGeneratingSummary(false);
    },
  });

  useEffect(() => {
    slugRequestRef.current = null;
    summaryRequestRef.current = null;
    tagsRequestRef.current = null;
    setIsGeneratingSlug(false);
    setIsGeneratingSummary(false);
    setIsGeneratingTags(false);
    prevTitleRef.current = initialData.title;
    setKvSnapshot(initialData);
    setSessionSynced(false);
  }, [postId]);

  // Leave the newest title unconsumed while a request is pending; settlement retries it.
  useEffect(() => {
    const session = generationRef.current;
    if (!session.titleReady) {
      if (post.title !== session.initialTitle) return;
      session.titleReady = true;
      prevTitleRef.current = post.title;
    }
    if (isFirstTitleMount.current) {
      isFirstTitleMount.current = false;
      prevTitleRef.current = debouncedTitle;
      return;
    }
    if (
      debouncedTitle !== post.title ||
      debouncedTitle === prevTitleRef.current ||
      slugRequestRef.current
    )
      return;
    prevTitleRef.current = debouncedTitle;
    if (
      !debouncedTitle.trim() ||
      generationRef.current.slugRevision !==
        generationRef.current.titleSlugRevision
    )
      return;
    const request = createGenerationRequest("slug", "auto");
    slugRequestRef.current = request;
    setIsGeneratingSlug(true);
    slugMutation.mutate(request);
  }, [debouncedTitle, post.title, postId, isGeneratingSlug]);

  const runReadTimeCalculation = (options?: { silent?: boolean }) => {
    const silent = options?.silent ?? false;
    if (!post.contentJson) {
      if (!silent) {
        toast.error(m.editor_action_no_content(), {
          description: m.editor_action_no_content_read_time(),
        });
      }
      return;
    }
    const request = {
      postId,
      session: generationRef.current.session,
      contentRevision: generationRef.current.contentRevision,
      readTimeRevision: generationRef.current.readTimeRevision,
      contentJson: post.contentJson,
      readTimeInMinutes: post.readTimeInMinutes,
    };
    const canApply = () => {
      const current = generationRef.current;
      return (
        current.postId === request.postId &&
        current.session === request.session &&
        current.contentRevision === request.contentRevision &&
        current.readTimeRevision === request.readTimeRevision
      );
    };
    if (!canApply()) return;
    const { cjkChars, englishWords, words } = contentStats;
    // Reading speed: ~400 CJK chars/min, ~200 English words/min.
    const mins = Math.max(1, Math.ceil(cjkChars / 400 + englishWords / 200));
    setPost((prev) =>
      canApply() &&
      prev.contentJson === request.contentJson &&
      prev.readTimeInMinutes === request.readTimeInMinutes
        ? { ...prev, readTimeInMinutes: mins }
        : prev,
    );
    if (!silent) {
      toast.success(m.editor_action_read_time_done(), {
        description: m.editor_action_read_time_desc({
          mins: String(mins),
          words: String(words),
        }),
      });
    }
  };

  // Debounce the source, but never apply an old body or erase a later manual value.
  useEffect(() => {
    const current = generationRef.current;
    if (!current.contentReady) {
      if (post.contentJson !== current.initialContent) return;
      current.contentReady = true;
      prevContentRef.current = post.contentJson;
      return;
    }
    if (isFirstContentMount.current) {
      isFirstContentMount.current = false;
      prevContentRef.current = debouncedContentJson;
      return;
    }
    if (
      debouncedContentJson !== post.contentJson ||
      debouncedContentJson === prevContentRef.current
    )
      return;
    prevContentRef.current = debouncedContentJson;
    if (
      !debouncedContentJson ||
      current.readTimeRevision !== current.contentReadTimeRevision
    )
      return;
    runReadTimeCalculation({ silent: true });
  }, [debouncedContentJson, post.contentJson, postId]);

  const handleGenerateSlug = () => {
    if (!post.title.trim()) {
      setError(m.editor_action_title_empty());
      return;
    }
    if (slugRequestRef.current) return;
    const request = createGenerationRequest("slug", "manual");
    slugRequestRef.current = request;
    prevTitleRef.current = post.title;
    setIsGeneratingSlug(true);
    slugMutation.mutate(request);
  };

  const handleCalculateReadTime = () => {
    runReadTimeCalculation({ silent: false });
  };

  const handleGenerateSummary = () => {
    if (!post.contentJson) {
      toast.error(m.editor_action_no_content(), {
        description: m.editor_action_no_content_summary(),
      });
      return;
    }
    if (summaryRequestRef.current) return;
    const request = createGenerationRequest("summary", "manual");
    summaryRequestRef.current = request;
    setIsGeneratingSummary(true);
    previewSummaryMutation.mutate(request);
  };

  const handleGenerateTags = async () => {
    if (tagsRequestRef.current) return;
    const current = generationRef.current;
    const request: TagsGenerationRequest = {
      postId,
      session: current.session,
      titleRevision: current.titleRevision,
      summaryRevision: current.summaryRevision,
      contentRevision: current.contentRevision,
      tagSelectionRevision: current.tagSelectionRevision,
      title: post.title,
      summary: post.summary,
      contentJson: post.contentJson,
      tagSelection: JSON.stringify(post.tagIds),
      tagIds: [...post.tagIds],
      allTags: [...allTags],
    };
    if (!canApplyTagsGeneration(request)) return;
    tagsRequestRef.current = request;
    setIsGeneratingTags(true);
    try {
      const generatedTagNames = await generateTagsFn({
        data: {
          title: request.title,
          summary: request.summary,
          content:
            typeof request.contentJson === "string"
              ? request.contentJson
              : JSON.stringify(request.contentJson),
          existingTags: request.allTags.map((tag) => tag.name),
        },
      });
      if (!canApplyTagsGeneration(request)) return;

      const newTagIds: Array<number> = [];
      const currentTagIds = new Set(request.tagIds);
      const processedNames = new Set<string>();
      for (const name of generatedTagNames) {
        if (!canApplyTagsGeneration(request)) return;
        const normalizedName = name.toLowerCase();
        if (processedNames.has(normalizedName)) continue;
        processedNames.add(normalizedName);
        const existingTag = request.allTags.find(
          (tag) => tag.name.toLowerCase() === normalizedName,
        );
        let tagId: number;
        if (existingTag) {
          tagId = existingTag.id;
        } else {
          // An already-admitted create cannot be cancelled; do not start another
          // create or apply its receipt once this editor snapshot is obsolete.
          const result = await createTagFn({ data: { name } });
          if (!canApplyTagsGeneration(request)) return;
          if (result.error) {
            // A concurrent name creation is an expected conflict; skip it.
            continue;
          }
          tagId = result.data.id;
        }
        if (!currentTagIds.has(tagId)) {
          newTagIds.push(tagId);
          currentTagIds.add(tagId);
        }
      }
      if (!canApplyTagsGeneration(request)) return;
      if (newTagIds.length > 0) {
        setPost((prev) =>
          canApplyTagsGeneration(request) &&
          prev.title === request.title &&
          prev.summary === request.summary &&
          prev.contentJson === request.contentJson &&
          JSON.stringify(prev.tagIds) === request.tagSelection
            ? { ...prev, tagIds: [...new Set([...prev.tagIds, ...newTagIds])] }
            : prev,
        );
        // Feedback belongs to the accepted snapshot, before any further await.
        toast.success(m.editor_action_tags_done(), {
          description: m.editor_action_tags_added({
            count: String(newTagIds.length),
          }),
        });
        await queryClient.invalidateQueries({
          queryKey: TAGS_KEYS.adminList({}),
        });
      } else {
        toast.info(m.editor_action_tags_done(), {
          description: m.editor_action_tags_none(),
        });
      }
    } catch (error) {
      if (!canApplyTagsGeneration(request)) return;
      console.error("Failed to generate tags:", error);
      toast.error(m.editor_action_tags_error(), {
        description:
          error instanceof Error
            ? error.message
            : m.editor_action_unknown_error(),
      });
    } finally {
      if (tagsRequestRef.current === request) {
        tagsRequestRef.current = null;
        const latest = generationRef.current;
        if (
          latest.postId === request.postId &&
          latest.session === request.session
        )
          setIsGeneratingTags(false);
      }
    }
  };

  return {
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
    isDirty,
    contentStats,
  };
}
