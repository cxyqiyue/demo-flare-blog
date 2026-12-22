import {
  Check,
  Film,
  Folder,
  Image as ImageIcon,
  Pencil,
  Trash2,
} from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { getOptimizedImageUrl } from "@/features/media/utils/media.utils";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { cn, formatBytes } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { useLongPress } from "../hooks/use-long-press";
import type { MediaDirectoryFile, MediaFolder } from "../types";
import { FlareMediaList } from "./flare-media-list";

interface MediaGridProps {
  media: Array<MediaDirectoryFile>;
  folders: Array<MediaFolder>;
  selectedIds: Set<string>;
  onToggleSelect: (key: string) => void;
  onPreview: (asset: MediaDirectoryFile) => void;
  onOpenFolder: (folder: string) => void;
  onRenameFolder?: (folder: MediaFolder) => void;
  onDeleteFolder?: (folder: MediaFolder) => void;
  onLoadMore?: () => void;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  linkedMediaIds?: Set<string>;
  onRefetch?: () => void;
}

const FolderCard = memo(
  ({
    folder,
    isSelected,
    onOpen,
    onToggleSelect,
    onRename,
    onDelete,
    selectionModeActive,
  }: {
    folder: MediaFolder;
    isSelected: boolean;
    onOpen: (folder: string) => void;
    onToggleSelect: (key: string) => void;
    onRename?: (folder: MediaFolder) => void;
    onDelete?: (folder: MediaFolder) => void;
    selectionModeActive: boolean;
  }) => {
    const handleStandardClick = () => {
      if (selectionModeActive) {
        onToggleSelect(folder.key);
      } else {
        onOpen(folder.key);
      }
    };

    const handleLongPress = () => {
      onToggleSelect(folder.key);
    };

    const longPressHandlers = useLongPress(
      handleLongPress,
      handleStandardClick,
      { delay: 500 },
    );

    return (
      <div
        {...longPressHandlers}
        className={cn(
          "group relative flex flex-col cursor-pointer transition-all duration-300 touch-manipulation select-none overflow-hidden",
          isFuwari
            ? isSelected
              ? "fuwari-card-base border border-(--fuwari-primary) bg-(--fuwari-primary)/5"
              : "fuwari-card-base border border-(--fuwari-input-border) hover:border-(--fuwari-primary)/50"
            : isFlare
              ? "rounded-2xl border border-border/60 bg-card shadow-sm hover:border-primary/50"
              : "rounded-none border",
          isFuwari
            ? undefined
            : isSelected
              ? "border-foreground bg-accent/20"
              : "border-border/50 hover:border-foreground/50",
        )}
      >
        {/* Selection Indicator */}
        <div
          className={`absolute top-0 left-0 z-30 p-2 transition-all duration-200 ${
            isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          }`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect(folder.key);
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
        >
          <div
            className={cn(
              "w-4 h-4 border flex items-center justify-center transition-colors",
              isSelected
                ? isFuwari
                  ? "rounded-md border-(--fuwari-primary) bg-(--fuwari-primary) text-white"
                  : "bg-foreground border-foreground"
                : isFuwari
                  ? "rounded-md border-(--fuwari-input-border) bg-(--fuwari-card-bg)/80 backdrop-blur-sm hover:border-(--fuwari-primary)/50"
                  : isFlare
                    ? "rounded-lg border-border bg-background/80 backdrop-blur-sm hover:border-primary"
                    : "bg-background/80 backdrop-blur-sm border-muted-foreground/50 hover:border-foreground",
            )}
          >
            {isSelected && (
              <Check size={10} className="text-background" strokeWidth={3} />
            )}
          </div>
        </div>

        {/* Folder Actions */}
        <div className="absolute top-0 right-0 z-20 flex gap-1 p-2 opacity-0 group-hover:opacity-100 transition-opacity">
          {onRename && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRename(folder);
              }}
              onMouseDown={(e) => e.stopPropagation()}
              className={cn(
                "flex items-center justify-center transition-colors",
                isFuwari
                  ? "w-7 h-7 rounded-lg bg-(--fuwari-card-bg)/80 backdrop-blur-sm fuwari-text-75 hover:text-(--fuwari-primary)"
                  : isFlare
                    ? "size-8 rounded-lg bg-background/80 text-muted-foreground hover:bg-primary/10 hover:text-primary"
                    : "w-6 h-6 bg-background/80 backdrop-blur-sm border border-border/50 text-muted-foreground hover:text-foreground",
              )}
            >
              <Pencil size={11} />
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(folder);
              }}
              onMouseDown={(e) => e.stopPropagation()}
              className={cn(
                "flex items-center justify-center transition-colors",
                isFuwari
                  ? "w-7 h-7 rounded-lg bg-(--fuwari-card-bg)/80 backdrop-blur-sm text-red-500 hover:text-red-600"
                  : "w-6 h-6 bg-background/80 backdrop-blur-sm border border-border/50 text-red-500 hover:text-red-600",
              )}
            >
              <Trash2 size={11} />
            </button>
          )}
        </div>

        {/* Icon */}
        <div
          className={cn(
            "aspect-square relative overflow-hidden flex items-center justify-center",
            isFuwari
              ? "bg-(--fuwari-btn-regular-bg)"
              : isFlare
                ? "bg-muted/30 border-b border-border/50"
                : "bg-muted/20 border-b border-border/30",
          )}
        >
          <Folder
            size={40}
            strokeWidth={1}
            className={
              isFuwari
                ? isSelected
                  ? "text-(--fuwari-primary)"
                  : "fuwari-text-50"
                : isSelected
                  ? "text-foreground"
                  : "text-muted-foreground/70"
            }
          />
        </div>

        {/* Info */}
        <div
          className={cn(
            "p-3 space-y-1.5",
            isFuwari ? "" : isFlare ? "bg-card" : "bg-background",
          )}
        >
          <div
            className={cn(
              "font-medium truncate",
              isFuwari
                ? "text-sm sm:text-base fuwari-text-90"
                : isFlare
                  ? "text-sm font-medium text-foreground"
                  : "text-[10px] font-mono text-foreground",
            )}
          >
            {folder.name}
          </div>
          <div
            className={cn(
              "flex justify-between items-center border-t pt-1.5",
              isFuwari
                ? "text-xs fuwari-text-50 border-(--fuwari-input-border)"
                : isFlare
                  ? "text-xs text-muted-foreground border-border/50"
                  : "text-[9px] text-muted-foreground font-mono tracking-wider uppercase border-border/30",
            )}
          >
            <span>{m.media_grid_folder()}</span>
          </div>
        </div>
      </div>
    );
  },
);

FolderCard.displayName = "FolderCard";

const MediaCard = memo(
  ({
    asset,
    isSelected,
    isLinked,
    isImage,
    onToggleSelect,
    onPreview,
    selectionModeActive,
  }: {
    asset: MediaDirectoryFile;
    isSelected: boolean;
    isLinked: boolean;
    isImage: boolean;
    onToggleSelect: (key: string) => void;
    onPreview: (asset: MediaDirectoryFile) => void;
    selectionModeActive: boolean;
  }) => {
    const [isLoaded, setIsLoaded] = useState(false);
    const thumbnailUrl =
      asset.url && !asset.url.startsWith("/images/")
        ? asset.url
        : getOptimizedImageUrl(asset.key, 400);

    const handleStandardClick = () => {
      if (selectionModeActive) {
        onToggleSelect(asset.key);
      } else {
        onPreview(asset);
      }
    };

    const handleLongPress = () => {
      onToggleSelect(asset.key);
    };

    const longPressHandlers = useLongPress(
      handleLongPress,
      handleStandardClick,
      {
        delay: 500,
      },
    );

    return (
      <div
        {...longPressHandlers}
        className={cn(
          "group relative flex flex-col cursor-pointer transition-all duration-300 touch-manipulation select-none overflow-hidden",
          isFuwari
            ? isSelected
              ? "fuwari-card-base border border-(--fuwari-primary) bg-(--fuwari-primary)/5"
              : isLinked
                ? "fuwari-card-base border border-emerald-500/50 bg-emerald-500/5"
                : "fuwari-card-base border border-(--fuwari-input-border) hover:border-(--fuwari-primary)/50"
            : isFlare
              ? "rounded-2xl border border-border/60 bg-card shadow-sm hover:border-primary/50"
              : "rounded-none border",
          isFuwari
            ? undefined
            : isSelected
              ? "border-foreground bg-accent/20"
              : isLinked
                ? "border-emerald-500/50 bg-emerald-500/5"
                : "border-border/50 hover:border-foreground/50",
        )}
      >
        {/* Selection Indicator (Top Left) */}
        <div
          className={`absolute top-0 left-0 z-30 p-2 transition-all duration-200 ${
            isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          }`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect(asset.key);
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
        >
          <div
            className={cn(
              "w-4 h-4 border flex items-center justify-center transition-colors",
              isSelected
                ? isFuwari
                  ? "rounded-md border-(--fuwari-primary) bg-(--fuwari-primary) text-white"
                  : "bg-foreground border-foreground"
                : isFuwari
                  ? "rounded-md border-(--fuwari-input-border) bg-(--fuwari-card-bg)/80 backdrop-blur-sm hover:border-(--fuwari-primary)/50"
                  : isFlare
                    ? "rounded-lg border-border bg-background/80 backdrop-blur-sm hover:border-primary"
                    : "bg-background/80 backdrop-blur-sm border-muted-foreground/50 hover:border-foreground",
            )}
          >
            {isSelected && (
              <Check size={10} className="text-background" strokeWidth={3} />
            )}
          </div>
        </div>

        {/* Linked Indicator */}
        {isLinked && (
          <div
            className={cn(
              "absolute top-0 right-0 z-20 px-2 py-1 bg-emerald-500 text-white",
              isFuwari
                ? "rounded-bl-lg text-xs"
                : "text-[9px] font-mono tracking-wider uppercase",
            )}
          >
            {m.media_grid_linked()}
          </div>
        )}

        {/* Preview */}
        <div
          className={cn(
            "aspect-square relative overflow-hidden",
            isFuwari
              ? "bg-(--fuwari-btn-regular-bg)"
              : isFlare
                ? "bg-muted/30 border-b border-border/50"
                : "bg-muted/20 border-b border-border/30",
          )}
        >
          {isImage ? (
            <>
              {!isLoaded && (
                <div
                  className={cn(
                    "absolute inset-0 flex items-center justify-center animate-pulse",
                    isFuwari
                      ? "bg-(--fuwari-btn-regular-bg)"
                      : isFlare
                        ? "bg-muted/30"
                        : "bg-muted/20",
                  )}
                >
                  <ImageIcon
                    size={20}
                    className={
                      isFuwari ? "fuwari-text-30" : "text-muted-foreground/40"
                    }
                  />
                </div>
              )}
              <img
                src={thumbnailUrl}
                alt={asset.fileName}
                className={`w-full h-full object-cover transition-all duration-500 ${
                  isLoaded ? "opacity-100" : "opacity-0"
                } ${isSelected ? "opacity-50" : ""}`}
                onLoad={() => setIsLoaded(true)}
              />
            </>
          ) : (
            <div
              className={cn(
                "w-full h-full flex items-center justify-center",
                isFuwari ? "fuwari-text-50" : "text-muted-foreground",
              )}
            >
              <Film size={24} strokeWidth={1} />
            </div>
          )}
        </div>

        {/* Info */}
        <div
          className={cn(
            "p-3 space-y-1.5",
            isFuwari ? "" : isFlare ? "bg-card" : "bg-background",
          )}
        >
          <div
            className={cn(
              "font-medium truncate transition-colors",
              isFuwari
                ? "text-sm sm:text-base fuwari-text-90"
                : isFlare
                  ? "text-sm font-medium text-foreground group-hover:text-primary"
                  : "text-[10px] font-mono text-foreground group-hover:text-foreground",
            )}
          >
            {asset.fileName}
          </div>
          <div
            className={cn(
              "flex justify-between items-center border-t pt-1.5",
              isFuwari
                ? "text-xs fuwari-text-50 border-(--fuwari-input-border)"
                : isFlare
                  ? "text-xs text-muted-foreground border-border/50"
                  : "text-[9px] text-muted-foreground font-mono tracking-wider uppercase border-border/30",
            )}
          >
            <span>{formatBytes(asset.sizeInBytes)}</span>
            <span>{asset.mimeType.split("/")[1]}</span>
          </div>
        </div>
      </div>
    );
  },
);

MediaCard.displayName = "MediaCard";

export function MediaGrid({
  media,
  folders,
  selectedIds,
  onToggleSelect,
  onPreview,
  onOpenFolder,
  onRenameFolder,
  onDeleteFolder,
  onLoadMore,
  hasMore,
  isLoadingMore,
  linkedMediaIds,
  onRefetch,
}: MediaGridProps) {
  const observerTarget = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const target = observerTarget.current;
    if (!target) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (
          entries[0].isIntersecting &&
          hasMore &&
          !isLoadingMore &&
          onLoadMore
        ) {
          onLoadMore();
        }
      },
      { threshold: 0.1 },
    );

    observer.observe(target);

    return () => {
      observer.disconnect();
    };
  }, [hasMore, isLoadingMore, onLoadMore]);

  const selectionModeActive = selectedIds.size > 0;

  if (isFlare)
    return (
      <FlareMediaList
        view="grid"
        media={media}
        folders={folders}
        selectedIds={selectedIds}
        onToggleSelect={onToggleSelect}
        onPreview={onPreview}
        onOpenFolder={onOpenFolder}
        onRenameFolder={onRenameFolder}
        onDeleteFolder={onDeleteFolder}
        onLoadMore={onLoadMore}
        hasMore={hasMore}
        isLoadingMore={isLoadingMore}
        linkedMediaIds={linkedMediaIds}
        onRefetch={onRefetch}
      />
    );

  if (media.length === 0 && folders.length === 0) {
    return (
      <div
        className={cn(
          "py-24 flex flex-col items-center justify-center gap-4",
          isFuwari
            ? "rounded-2xl border border-dashed border-(--fuwari-input-border) bg-(--fuwari-input-bg) text-center px-6"
            : "text-muted-foreground border border-dashed border-border/30 bg-muted/5",
        )}
      >
        <ImageIcon
          size={32}
          strokeWidth={1}
          className={cn(isFuwari ? "opacity-30 fuwari-text-30" : "opacity-20")}
        />
        <div
          className={cn(
            "text-center",
            isFuwari
              ? "text-sm sm:text-base fuwari-text-50"
              : "font-mono text-xs",
          )}
        >
          <span
            className={cn(
              "block mb-2",
              isFuwari ? "" : "uppercase tracking-widest",
            )}
          >
            {m.media_grid_empty()}
          </span>
          {onRefetch && (
            <button
              onClick={onRefetch}
              className={cn(
                isFuwari
                  ? "text-sm font-medium text-(--fuwari-primary) hover:underline"
                  : "text-[10px] uppercase tracking-widest font-bold hover:underline opacity-50 hover:opacity-100",
              )}
            >
              {isFuwari
                ? m.media_grid_refresh()
                : `[ ${m.media_grid_refresh()} ]`}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-12">
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-6">
        {folders.map((folder) => {
          const isSelected = selectedIds.has(folder.key);
          return (
            <FolderCard
              key={folder.key}
              folder={folder}
              isSelected={isSelected}
              onOpen={onOpenFolder}
              onToggleSelect={onToggleSelect}
              onRename={onRenameFolder}
              onDelete={onDeleteFolder}
              selectionModeActive={selectionModeActive}
            />
          );
        })}

        {media.map((asset) => {
          const isSelected = selectedIds.has(asset.key);
          const isLinked = linkedMediaIds?.has(asset.key) ?? false;
          const isImage = asset.mimeType.startsWith("image/");

          return (
            <MediaCard
              key={asset.key}
              asset={asset}
              isSelected={isSelected}
              isLinked={isLinked}
              isImage={isImage}
              onToggleSelect={onToggleSelect}
              onPreview={onPreview}
              selectionModeActive={selectionModeActive}
            />
          );
        })}
      </div>

      {/* Loading / Sentinel */}
      <div
        ref={observerTarget}
        className="py-12 flex flex-col items-center justify-center gap-4"
      >
        {isLoadingMore ? (
          <div className="flex flex-col items-center gap-4">
            <div
              className={cn(
                "w-8 h-8 rounded-full border-2 border-t-transparent animate-spin",
                isFuwari
                  ? "border-(--fuwari-primary)"
                  : "border-t-foreground border-r-transparent border-b-transparent border-l-transparent rounded-none",
              )}
            />
            <span
              className={cn(
                "animate-pulse",
                isFuwari
                  ? "text-xs sm:text-sm fuwari-text-50"
                  : "text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground",
              )}
            >
              {m.media_grid_loading()}
            </span>
          </div>
        ) : !hasMore && (media.length > 0 || folders.length > 0) ? (
          <div
            className={cn(
              "flex items-center gap-2",
              isFuwari ? "fuwari-text-30" : "opacity-50",
            )}
          >
            <div
              className={cn(
                "h-px w-12",
                isFuwari ? "bg-(--fuwari-input-border)" : "bg-border",
              )}
            />
            <span
              className={cn(
                isFuwari
                  ? "text-xs sm:text-sm"
                  : "text-[9px] font-mono uppercase tracking-widest text-muted-foreground",
              )}
            >
              {m.media_grid_end()}
            </span>
            <div
              className={cn(
                "h-px w-12",
                isFuwari ? "bg-(--fuwari-input-border)" : "bg-border",
              )}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
