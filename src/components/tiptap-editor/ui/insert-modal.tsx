import { ClientOnly } from "@tanstack/react-router";
import {
  Check,
  Globe,
  Image as ImageIcon,
  Link as LinkIcon,
  Loader2,
  Search,
  Upload,
  X,
} from "lucide-react";
import type React from "react";
import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useArticleImageHostingConfig } from "@/features/image-hosting/hooks/use-article-image-hosting-config";
import { useMediaPicker } from "@/features/media/components/media-library/hooks";
import type { MediaAsset } from "@/features/media/components/media-library/types";
import { getOptimizedImageUrl } from "@/features/media/utils/media.utils";
import { useDelayUnmount } from "@/hooks/use-delay-unmount";
import { useDialogLifecycle } from "@/hooks/use-dialog-lifecycle";
import { isFlare } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";

export type ModalType = "LINK" | "IMAGE" | null;

interface InsertModalProps {
  type: ModalType;
  sessionId?: number;
  initialUrl?: string;
  onClose: () => void;
  onSubmit: (url: string, attrs?: { width?: number; height?: number }) => void;
  /** onProgress 回调携带真实上传进度（fraction ∈ [0,1]），用于内嵌进度条 */
  onFileUpload?: (
    file: File,
    onProgress?: (fraction: number) => void,
  ) => Promise<string | null>;
  /** 批量上传完成回调：按选择顺序插入多张图片 */
  onFilesUploaded?: (results: Array<EditorImageUploadResult>) => void;
}

export interface EditorImageUploadResult {
  url: string;
  width?: number;
  height?: number;
}

const MediaItem = memo(
  ({
    media,
    isSelected,
    onSelect,
  }: {
    media: MediaAsset;
    isSelected: boolean;
    onSelect: (m: MediaAsset) => void;
  }) => {
    const [isLoaded, setIsLoaded] = useState(false);

    return (
      <button
        type="button"
        aria-label={media.fileName}
        aria-pressed={isSelected}
        onClick={() => onSelect(media)}
        className={`
                relative aspect-square border cursor-pointer transition-all duration-500 bg-muted/30 group overflow-hidden ${isFlare ? "rounded-xl" : "rounded-sm"} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary
                ${
                  isSelected
                    ? "border-primary opacity-100 shadow-lg"
                    : "border-border opacity-60 hover:opacity-100 hover:border-foreground"
                }
            `}
      >
        {!isLoaded && (
          <div className="absolute inset-0 bg-muted animate-pulse flex items-center justify-center">
            <ImageIcon size={18} className="text-muted-foreground/30" />
          </div>
        )}

        <img
          src={
            media.url.startsWith("/images/")
              ? getOptimizedImageUrl(media.key)
              : media.url
          }
          alt={media.fileName}
          className={`w-full h-full object-cover transition-all duration-1000 ${
            isLoaded ? "opacity-100" : "opacity-0"
          } ${isSelected ? "scale-105" : "group-hover:scale-110"}`}
          loading="lazy"
          onLoad={() => setIsLoaded(true)}
        />

        {isSelected && (
          <div className="absolute inset-0 bg-primary/10 flex items-center justify-center backdrop-blur-[1px]">
            <div className="bg-primary text-primary-foreground rounded-full p-1.5 shadow-xl animate-in zoom-in-50 duration-300">
              <Check size={14} strokeWidth={3} />
            </div>
          </div>
        )}
      </button>
    );
  },
);

MediaItem.displayName = "MediaItem";

const InsertModalInternal: React.FC<InsertModalProps> = ({
  type,
  sessionId,
  initialUrl = "",
  onClose,
  onSubmit,
  onFileUpload,
  onFilesUploaded,
}) => {
  const isMounted = !!type;
  const shouldRender = useDelayUnmount(isMounted, 500);
  const [activeType, setActiveType] = useState<ModalType>(type);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const urlInputId = useId();

  useEffect(() => {
    if (type) setActiveType(type);
  }, [type]);

  const [inputUrl, setInputUrl] = useState(initialUrl);
  const [selectedMedia, setSelectedMedia] = useState<MediaAsset | null>(null);
  const [uploading, setUploading] = useState(false);
  // 当前上传文件的真实进度（0~1）与批量计数；null = 未开始/不可用
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadIndex, setUploadIndex] = useState(0);
  const [uploadTotal, setUploadTotal] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadSessionRef = useRef(0);
  const uploadingRef = useRef(false);

  useLayoutEffect(() => {
    uploadSessionRef.current += 1;
    uploadingRef.current = false;
    setUploading(false);
    setUploadProgress(null);
    setUploadIndex(0);
    setUploadTotal(0);
    return () => {
      uploadSessionRef.current += 1;
    };
  }, [type, sessionId]);

  const handleClose = () => {
    uploadSessionRef.current += 1;
    uploadingRef.current = false;
    onClose();
  };

  useDialogLifecycle(
    isMounted && shouldRender,
    panelRef,
    handleClose,
    type === "LINK" ? urlInputRef : searchInputRef,
  );

  const { enabled: articleImageHostingEnabled } =
    useArticleImageHostingConfig();

  const {
    mediaItems,
    searchQuery,
    setSearchQuery,
    loadMore,
    hasMore,
    isLoadingMore,
    isPending,
    viewerIdentity,
  } = useMediaPicker({
    enabled: type === "IMAGE" && !articleImageHostingEnabled,
  });

  useLayoutEffect(() => {
    setSelectedMedia(null);
    setInputUrl(initialUrl);
    setSearchQuery("");
  }, [viewerIdentity]);

  const observerTarget = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const target = observerTarget.current;
    if (!target) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !isLoadingMore) {
          loadMore();
        }
      },
      { threshold: 0.1 },
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, isLoadingMore, loadMore]);

  useEffect(() => {
    if (type) {
      setInputUrl(initialUrl);
      setSelectedMedia(null);
      setSearchQuery("");
    }
  }, [initialUrl, type, setSearchQuery]);

  const uploadWithOptions = async (file: File, session: number) => {
    if (!onFileUpload) return null;
    setUploadProgress(0);
    try {
      return await onFileUpload(file, (fraction) => {
        if (uploadSessionRef.current === session) {
          setUploadProgress(Math.max(0, Math.min(1, fraction)));
        }
      });
    } finally {
      if (uploadSessionRef.current === session) setUploadProgress(null);
    }
  };

  const handleFileUpload = async (file: File) => {
    if (!onFileUpload || type !== "IMAGE" || uploadingRef.current) return;
    const session = uploadSessionRef.current;
    uploadingRef.current = true;
    setUploading(true);
    setUploadTotal(1);
    setUploadIndex(1);
    try {
      const url = await uploadWithOptions(file, session);
      if (uploadSessionRef.current !== session) return;
      if (url) {
        onSubmit(url);
      }
    } finally {
      if (uploadSessionRef.current === session) {
        uploadingRef.current = false;
        setUploading(false);
      }
    }
  };

  const handleFilesUpload = async (files: Array<File>) => {
    if (
      !onFileUpload ||
      type !== "IMAGE" ||
      files.length === 0 ||
      uploadingRef.current
    )
      return;
    const session = uploadSessionRef.current;
    uploadingRef.current = true;
    setUploading(true);
    setUploadTotal(files.length);
    try {
      const results: Array<EditorImageUploadResult> = [];
      for (let i = 0; i < files.length; i += 1) {
        if (uploadSessionRef.current !== session) return;
        setUploadIndex(i + 1);
        const url = await uploadWithOptions(files[i], session);
        if (uploadSessionRef.current !== session) return;
        if (url) {
          results.push({ url });
        }
      }
      if (results.length > 0) {
        if (onFilesUploaded) {
          onFilesUploaded(results);
        } else {
          onSubmit(results[results.length - 1].url);
        }
      }
    } finally {
      if (uploadSessionRef.current === session) {
        uploadingRef.current = false;
        setUploading(false);
      }
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    if (files.length === 1) {
      handleFileUpload(files[0]);
    } else {
      handleFilesUpload(files);
    }
  };

  const handleSubmit = () => {
    if (!type || uploadingRef.current) return;
    const trimmed = inputUrl.trim();
    if (activeType === "LINK") {
      // Allow empty submit to support "remove link" when editing an existing link.
      if (trimmed || initialUrl.trim()) onSubmit(trimmed);
      return;
    }

    if (trimmed) {
      if (selectedMedia && selectedMedia.url === trimmed) {
        onSubmit(trimmed, {
          width: selectedMedia.width || undefined,
          height: selectedMedia.height || undefined,
        });
      } else {
        onSubmit(trimmed);
      }
    }
  };

  if (!shouldRender) return null;

  const Title = isFlare ? "h2" : "span";

  return createPortal(
    <div
      className={`fixed inset-0 z-100 flex items-center justify-center p-4 md:p-6 transition-all duration-300 ease-out ${
        isMounted
          ? "opacity-100 pointer-events-auto"
          : "opacity-0 pointer-events-none"
      }`}
    >
      {/* Backdrop */}
      <div
        className={
          isFlare
            ? "absolute inset-0 bg-black/40 backdrop-blur-sm"
            : "absolute inset-0 bg-background/80 backdrop-blur-sm"
        }
        onClick={handleClose}
      />

      {/* Modal Content - Command Palette Style */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-hidden={!isMounted}
        inert={!isMounted}
        tabIndex={-1}
        className={`
            ${
              isFlare
                ? "relative flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card font-sans text-foreground shadow-2xl outline-none"
                : "relative w-full max-w-2xl bg-background border border-border shadow-2xl flex flex-col overflow-hidden rounded-none max-h-[80vh]"
            }
            transition-all duration-300 ease-out transform
            ${
              isMounted
                ? "translate-y-0 scale-100 opacity-100"
                : "translate-y-4 scale-[0.98] opacity-0"
            }
       `}
      >
        {/* Header */}
        <div
          className={
            isFlare
              ? "flex shrink-0 items-start justify-between gap-3 border-b border-border/60 p-4 sm:px-6 sm:py-5"
              : "flex justify-between items-center p-6 border-b border-border/50 bg-muted/5"
          }
        >
          <div
            className={
              isFlare
                ? "flex min-w-0 items-center gap-3"
                : "flex items-center gap-3"
            }
          >
            <div
              className={
                isFlare
                  ? "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"
                  : "flex items-center justify-center w-8 h-8 border border-border bg-background text-foreground"
              }
            >
              {activeType === "LINK" ? (
                <LinkIcon size={14} />
              ) : (
                <ImageIcon size={14} />
              )}
            </div>
            <div className={isFlare ? "min-w-0" : "flex flex-col"}>
              {!isFlare && (
                <span className="text-xs uppercase tracking-widest font-mono text-muted-foreground leading-none mb-1">
                  COMMAND
                </span>
              )}
              <Title
                id={titleId}
                className={
                  isFlare
                    ? "break-words text-xl font-semibold leading-7"
                    : "text-base font-bold font-mono tracking-wider text-foreground uppercase"
                }
              >
                {activeType === "LINK"
                  ? m.editor_insert_link_title()
                  : m.editor_insert_media_title()}
              </Title>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label={m.common_close()}
            className={
              isFlare
                ? "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
                : "p-2 text-muted-foreground hover:text-foreground transition-colors hover:bg-muted/10"
            }
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        <div
          className={
            isFlare
              ? "flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
              : "flex flex-col flex-1 overflow-hidden min-h-0 bg-background"
          }
        >
          {activeType === "IMAGE" && (
            <div className="flex flex-col flex-1 min-h-0">
              {articleImageHostingEnabled ? (
                <div
                  className={
                    isFlare
                      ? "flex flex-1 flex-col items-center justify-center gap-4 bg-muted/20 p-4 text-center sm:p-6"
                      : "flex-1 flex flex-col items-center justify-center gap-4 p-6 text-center bg-muted/5"
                  }
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/jpg,image/gif,image/webp"
                    className="hidden"
                    multiple
                    onChange={handleFileInputChange}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                    className={
                      isFlare
                        ? "flex min-h-11 items-center justify-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
                        : "flex items-center gap-3 px-6 py-3 border border-border hover:bg-muted/20 transition-colors disabled:opacity-50"
                    }
                  >
                    {uploading ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : (
                      <Upload size={16} />
                    )}
                    <span
                      className={
                        isFlare ? "text-sm tabular-nums" : "text-sm font-mono"
                      }
                    >
                      {uploading
                        ? uploadTotal > 1
                          ? m.editor_image_uploading_batch({
                              index: uploadIndex,
                              total: uploadTotal,
                            })
                          : m.editor_image_uploading()
                        : m.editor_image_upload_local()}
                    </span>
                  </button>
                  {uploading && uploadProgress !== null && (
                    <div
                      className={
                        isFlare
                          ? "w-64 max-w-full h-1.5 overflow-hidden rounded-full bg-border/60"
                          : "w-64 h-1.5 overflow-hidden rounded-full bg-border/60"
                      }
                    >
                      <div
                        className="h-full rounded-full bg-primary transition-[width] duration-150 ease-out"
                        style={{
                          width: `${Math.round(uploadProgress * 100)}%`,
                        }}
                      />
                    </div>
                  )}
                  <p
                    className={
                      isFlare
                        ? "max-w-md text-sm leading-6 text-muted-foreground"
                        : "max-w-md text-xs text-muted-foreground/60"
                    }
                  >
                    {m.editor_insert_image_hosting_hint()}
                  </p>
                </div>
              ) : (
                <>
                  {/* Search Bar */}
                  <div className="relative shrink-0 border-b border-border/50">
                    <Search
                      className="absolute left-6 top-1/2 -translate-y-1/2 text-muted-foreground"
                      size={14}
                    />
                    <input
                      ref={searchInputRef}
                      type="text"
                      aria-label={m.editor_insert_search_placeholder()}
                      placeholder={m.editor_insert_search_placeholder()}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className={
                        isFlare
                          ? "min-h-14 w-full bg-transparent py-4 pl-12 pr-6 font-sans text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-primary sm:text-sm"
                          : "w-full bg-transparent border-none text-foreground text-sm font-mono pl-12 pr-6 py-4 focus:ring-0 placeholder:text-muted-foreground/40"
                      }
                    />
                  </div>

                  {/* Media Grid */}
                  <div
                    className={
                      isFlare
                        ? "min-h-32 flex-1 overflow-y-auto overscroll-contain bg-muted/20 p-4 sm:p-6"
                        : "flex-1 overflow-y-auto custom-scrollbar p-6 bg-muted/5"
                    }
                  >
                    {isPending ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                        {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                          <div
                            key={i}
                            className={`aspect-square bg-muted/20 animate-pulse border border-border/20 ${isFlare ? "rounded-xl" : ""}`}
                          />
                        ))}
                      </div>
                    ) : mediaItems.length === 0 ? (
                      <div className="h-48 flex flex-col items-center justify-center text-muted-foreground gap-2">
                        <Search size={24} className="opacity-20" />
                        <span
                          className={
                            isFlare ? "text-sm leading-6" : "text-sm font-mono"
                          }
                        >
                          {m.media_grid_empty()}
                        </span>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 content-start pb-4">
                        {mediaItems.map((media) => (
                          <MediaItem
                            key={media.key}
                            media={media}
                            isSelected={selectedMedia?.key === media.key}
                            onSelect={(asset) => {
                              setSelectedMedia(asset);
                              setInputUrl(asset.url);
                            }}
                          />
                        ))}
                        <div
                          ref={observerTarget}
                          className="col-span-full h-8 flex items-center justify-center p-4"
                        >
                          {isLoadingMore && (
                            <Loader2
                              size={14}
                              className="animate-spin text-muted-foreground"
                            />
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* URL Input Area */}
          <div
            className={
              isFlare
                ? "shrink-0 space-y-3 border-t border-border/60 bg-card p-4 sm:p-6"
                : "p-6 space-y-4 border-t border-border/50 bg-background"
            }
          >
            <div className="flex items-center gap-2 mb-2">
              <Globe size={12} className="text-muted-foreground" />
              <label
                htmlFor={urlInputId}
                className={
                  isFlare
                    ? "text-sm font-medium text-foreground"
                    : "text-xs uppercase tracking-widest font-mono text-muted-foreground"
                }
              >
                {activeType === "IMAGE"
                  ? m.editor_insert_external_link()
                  : m.editor_insert_target_url()}
              </label>
            </div>
            <div className="group relative">
              <span className="absolute left-0 top-1/2 -translate-y-1/2 text-muted-foreground font-mono text-sm pointer-events-none group-focus-within:text-foreground transition-colors"></span>
              <input
                ref={urlInputRef}
                id={urlInputId}
                type="text"
                value={inputUrl}
                onChange={(e) => {
                  setInputUrl(e.target.value);
                  if (selectedMedia) setSelectedMedia(null);
                }}
                onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
                placeholder="https://..."
                className={
                  isFlare
                    ? "min-h-11 w-full min-w-0 rounded-xl border border-border bg-card px-3 py-2 font-mono text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:text-sm"
                    : "w-full bg-transparent border-b border-border text-foreground font-mono text-base py-2 pl-4 focus:border-foreground focus:outline-none transition-all placeholder:text-muted-foreground/20"
                }
              />
            </div>
          </div>
        </div>

        {/* Actions Footer */}
        <div
          className={
            isFlare
              ? "flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border/60 p-4 sm:px-6"
              : "flex items-center justify-end gap-0 border-t border-border/50"
          }
        >
          <button
            type="button"
            onClick={handleClose}
            className={
              isFlare
                ? "min-h-11 rounded-xl border border-border px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                : "flex-1 px-6 py-4 text-xs font-mono font-bold uppercase tracking-widest text-muted-foreground hover:text-foreground hover:bg-muted/10 transition-colors border-r border-border/50"
            }
          >
            {isFlare
              ? m.editor_insert_cancel()
              : `[ ${m.editor_insert_cancel()} ]`}
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={
              activeType === "LINK"
                ? !inputUrl.trim() && !initialUrl.trim()
                : !inputUrl.trim()
            }
            className={
              isFlare
                ? "min-h-11 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground"
                : "flex-1 px-6 py-4 text-xs font-mono font-bold uppercase tracking-widest text-foreground hover:bg-foreground hover:text-background transition-all disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-foreground"
            }
          >
            {!isFlare && "[ "}
            {activeType === "LINK" && !inputUrl.trim() && initialUrl.trim()
              ? m.editor_insert_remove()
              : m.editor_insert_confirm()}
            {!isFlare && " ]"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

const InsertModal: React.FC<InsertModalProps> = (props) => {
  return (
    <ClientOnly>
      <InsertModalInternal {...props} />
    </ClientOnly>
  );
};

export default InsertModal;
