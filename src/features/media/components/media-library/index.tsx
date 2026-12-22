import { ChevronRight, Folder, Home, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import ConfirmationModal from "@/components/ui/confirmation-modal";
import {
  getMediaDirectoryFn,
  listExternalDirectoryFn,
} from "@/features/media/api/media.api";
import {
  FlareAdminHeader,
  FlareAdminState,
} from "@/features/theme/themes/flare/components/admin/page";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { cn, formatBytes } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import {
  FolderModal,
  MediaGrid,
  MediaPreviewModal,
  MediaTable,
  MediaToolbar,
  MoveModal,
  ProviderSelector,
  UploadModal,
} from "./components";
import { useMediaLibrary, useMediaProviders, useMediaUpload } from "./hooks";
import type { MediaDirectoryFile, MediaFolder } from "./types";

export function MediaLibrary() {
  const { providers } = useMediaProviders();
  const {
    currentProviderId,
    currentProvider,
    setProvider,
    isExternal,
    mediaItems,
    folders,
    currentFolder,
    setFolder,
    breadcrumbs,
    view,
    setView,
    sortBy,
    sortDir,
    setSort,
    copyFormat,
    setCopyFormat,
    searchQuery,
    setSearchQuery,
    unusedOnly,
    setUnusedOnly,
    selectedIds,
    toggleSelection,
    selectAll,
    deleteTarget,
    deletePreview,
    isDeleting,
    requestDelete,
    confirmDelete,
    deleteFromPreview,
    cancelDelete,
    loadMore,
    hasMore,
    isLoadingMore,
    isPending,
    totalMediaSize,
    updateAsset,
    moveFile,
    moveFiles,
    refetch,
    linkedMediaIds,
    createFolder,
    renameFolder,
    externalError,
  } = useMediaLibrary(providers);

  const {
    isOpen: isUploadOpen,
    setIsOpen: setIsUploadOpen,
    queue: uploadQueue,
    isDragging,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    processFiles,
    reset: resetUpload,
    canUpload,
  } = useMediaUpload({ provider: currentProvider });

  // Upload is always available for any provider that supports it
  const uploadDisabled = !canUpload;

  // View State
  const [previewAsset, setPreviewAsset] = useState<MediaDirectoryFile | null>(
    null,
  );
  const [isNewFolderOpen, setIsNewFolderOpen] = useState(false);
  useEffect(() => {
    setPreviewAsset(null);
  }, [currentProviderId]);
  const [renameFolderTarget, setRenameFolderTarget] =
    useState<MediaFolder | null>(null);
  const [uploadFolder, setUploadFolder] = useState<string>("");
  const [isMoveOpen, setIsMoveOpen] = useState(false);

  // Reset upload folder when modal opens
  useEffect(() => {
    if (isUploadOpen) {
      setUploadFolder(currentFolder);
    }
  }, [isUploadOpen, currentFolder]);

  const isSearching = searchQuery.trim().length > 0;

  // Inline "create folder" used by the upload/move target pickers.
  // Creates inside the current browsed directory and returns the new key.
  const canCreateFolderHere = currentProvider?.canCreateFolder ?? false;
  const inlineCreateFolder = canCreateFolderHere
    ? async (name: string, parent = currentFolder) => {
        const result = await createFolder.mutateAsync({ name, parent });
        return result.error ? undefined : result.data?.key;
      }
    : undefined;

  // 逐级下钻：读取指定目录的子文件夹（移动/上传目标选择器使用）
  const loadSubFolders = useCallback(
    async (path: string): Promise<MediaFolder[]> => {
      if (isExternal && currentProviderId) {
        const res = await listExternalDirectoryFn({
          data: {
            providerId: currentProviderId,
            folder: path || undefined,
          },
        });
        if ("error" in res && res.error) throw new Error("Folder unavailable");
        return res.folders ?? [];
      }
      if (!isExternal) {
        const res = await getMediaDirectoryFn({
          data: { folder: path || undefined },
        });
        return res.folders ?? [];
      }
      throw new Error("No provider selected");
    },
    [isExternal, currentProviderId],
  );

  // 批量移动：仅文件可移动，选中的文件夹跳过
  const selectedKeysArr = Array.from(selectedIds);
  const moveFileKeys = selectedKeysArr.filter((key) => !key.endsWith("/"));
  const moveSkippedFolderCount = selectedKeysArr.length - moveFileKeys.length;

  const canMoveBatch =
    currentProvider?.canMove !== false && moveFileKeys.length > 0;

  const handleBatchMoveSubmit = async (targetFolder: string) => {
    try {
      const result = await moveFiles.mutateAsync({
        keys: moveFileKeys,
        targetFolder,
      });
      const committedWithCleanupWarning =
        result.error === "MEDIA_SOURCE_DELETE_FAILED" &&
        moveFileKeys.every((key) => result.movedKeys.includes(key));
      if (
        result.failedKeys.length === 0 &&
        (!result.error || committedWithCleanupWarning)
      )
        setIsMoveOpen(false);
    } catch {
      // The mutation error handler reports transport failures; keep the dialog open.
    }
  };

  const handleDeleteRequest = () => {
    requestDelete(Array.from(selectedIds));
  };

  const handleFileDelete = (asset: MediaDirectoryFile) => {
    const allowed = requestDelete([asset.key]);
    if (isFlare) return;
    if (allowed.length > 0) {
      confirmDelete(allowed);
    }
  };

  const handleFolderDelete = (folder: MediaFolder) => {
    const allowed = requestDelete([folder.key]);
    if (isFlare) return;
    if (allowed.length > 0) {
      confirmDelete(allowed);
    }
  };

  const confirmMessage = deletePreview
    ? deletePreview.folders > 0 && deletePreview.files > 0
      ? m.media_delete_confirm_mixed({
          folders: deletePreview.folders,
          files: deletePreview.files,
        })
      : deletePreview.folders > 0
        ? m.media_delete_confirm_folders({ count: deletePreview.folders })
        : m.media_delete_confirm_desc({ count: deletePreview.files })
    : m.media_delete_confirm_desc({ count: deleteTarget?.length ?? 0 });

  if (isFuwari) {
    return (
      <div className="flex flex-col gap-4">
        {/* Header Section */}
        <div
          className="fuwari-card-base p-4 sm:p-5 md:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 fuwari-onload-animation"
          style={{ animationDelay: "100ms" }}
        >
          <div className="space-y-1 min-w-0">
            <h1 className="text-lg sm:text-xl font-bold fuwari-text-90">
              {m.media_title()}
            </h1>
            <p className="text-xs sm:text-sm fuwari-text-50">
              {m.media_stats_assets({
                count: mediaItems.length,
                size: formatBytes(totalMediaSize ?? 0),
              })}
            </p>
          </div>
          <Button
            onClick={() => setIsUploadOpen(true)}
            disabled={uploadDisabled}
            title={
              uploadDisabled
                ? m.media_upload_disabled_by_image_hosting_desc()
                : undefined
            }
            className="gap-2 shrink-0"
          >
            <Plus size={14} strokeWidth={1.5} />
            <span className="hidden sm:inline">{m.media_upload_btn()}</span>
          </Button>
        </div>

        {/* Provider Selector + Breadcrumb */}
        <div
          className="fuwari-card-base p-3 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 fuwari-onload-animation"
          style={{ animationDelay: "150ms" }}
        >
          <ProviderSelector
            providers={providers}
            currentId={currentProviderId}
            onSelect={setProvider}
          />

          {/* Breadcrumb */}
          <nav
            aria-label="breadcrumb"
            className="flex items-center gap-1 flex-wrap text-xs sm:text-sm"
          >
            <button
              type="button"
              onClick={() => setFolder("")}
              className={cn(
                "flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition-colors",
                currentFolder
                  ? "fuwari-text-50 hover:bg-(--fuwari-btn-plain-bg-hover) hover:text-(--fuwari-primary)"
                  : "bg-(--fuwari-primary)/10 text-(--fuwari-primary) font-semibold",
              )}
            >
              <Home size={14} strokeWidth={1.5} />
              {m.media_breadcrumb_root()}
            </button>
            {breadcrumbs.map((crumb) => (
              <span key={crumb.path} className="flex items-center gap-1">
                <ChevronRight size={14} className="fuwari-text-30" />
                <button
                  type="button"
                  onClick={() => setFolder(crumb.path)}
                  className={cn(
                    "rounded-lg px-2.5 py-1.5 transition-colors",
                    crumb.path === currentFolder
                      ? "bg-(--fuwari-primary)/10 text-(--fuwari-primary) font-semibold"
                      : "fuwari-text-50 hover:bg-(--fuwari-btn-plain-bg-hover) hover:text-(--fuwari-primary)",
                  )}
                >
                  {crumb.label}
                </button>
              </span>
            ))}
          </nav>
        </div>

        <div
          className="flex flex-col gap-4 fuwari-onload-animation"
          style={{ animationDelay: "200ms" }}
        >
          {/* Toolbar */}
          <MediaToolbar
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            unusedOnly={unusedOnly}
            onUnusedOnlyChange={setUnusedOnly}
            view={view}
            onViewChange={setView}
            sortBy={sortBy}
            sortDir={sortDir}
            onSortChange={setSort}
            copyFormat={copyFormat}
            onCopyFormatChange={setCopyFormat}
            selectedCount={selectedIds.size}
            totalCount={mediaItems.length + folders.length}
            searching={isSearching}
            onSelectAll={selectAll}
            onDelete={handleDeleteRequest}
            onNewFolder={
              currentProvider?.canCreateFolder
                ? () => setIsNewFolderOpen(true)
                : undefined
            }
            onMove={
              currentProvider?.canMove !== false
                ? () => setIsMoveOpen(true)
                : undefined
            }
            canMoveFiles={canMoveBatch}
            selectedKeys={selectedIds}
            mediaItems={mediaItems}
            canDelete={currentProvider?.canDelete ?? false}
          />

          {/* Content */}
          <div className="fuwari-card-base p-4 sm:p-6">
            {isPending ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-6">
                {Array.from({ length: 12 }).map((_, i) => (
                  <div
                    key={i}
                    className="flex flex-col space-y-3 animate-pulse"
                  >
                    <div className="aspect-square rounded-2xl bg-(--fuwari-btn-regular-bg)" />
                    <div className="space-y-2 px-1">
                      <div className="h-3 w-3/4 rounded-lg bg-(--fuwari-btn-regular-bg)" />
                      <div className="flex justify-between">
                        <div className="h-2 w-1/4 rounded-lg bg-(--fuwari-btn-regular-bg)" />
                        <div className="h-2 w-1/4 rounded-lg bg-(--fuwari-btn-regular-bg)" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : mediaItems.length === 0 &&
              folders.length === 0 &&
              isExternal ? (
              <div className="flex flex-col items-center justify-center py-20 text-center max-w-lg mx-auto">
                {externalError ? (
                  <>
                    <p className="text-sm fuwari-text-75 break-all leading-relaxed">
                      {externalError}
                    </p>
                  </>
                ) : (
                  <p className="text-sm fuwari-text-50">
                    {m.media_empty_provider()}
                  </p>
                )}
                <Button variant="ghost" onClick={refetch} className="mt-4">
                  {m.media_grid_refresh()}
                </Button>
              </div>
            ) : view === "table" ? (
              <MediaTable
                media={mediaItems}
                folders={folders}
                selectedIds={selectedIds}
                onToggleSelect={toggleSelection}
                onPreview={setPreviewAsset}
                onOpenFolder={setFolder}
                onRenameFolder={
                  currentProvider?.canCreateFolder
                    ? setRenameFolderTarget
                    : undefined
                }
                onDeleteFolder={
                  currentProvider?.canDelete ? handleFolderDelete : undefined
                }
                onRenameFile={
                  currentProvider?.canRename !== false
                    ? setPreviewAsset
                    : undefined
                }
                onDeleteFile={
                  currentProvider?.canDelete ? handleFileDelete : undefined
                }
                onLoadMore={loadMore}
                hasMore={hasMore}
                isLoadingMore={isLoadingMore}
                onRefetch={refetch}
              />
            ) : (
              <MediaGrid
                media={mediaItems}
                folders={folders}
                selectedIds={selectedIds}
                onToggleSelect={toggleSelection}
                onPreview={setPreviewAsset}
                onOpenFolder={setFolder}
                onRenameFolder={
                  currentProvider?.canCreateFolder
                    ? setRenameFolderTarget
                    : undefined
                }
                onDeleteFolder={
                  currentProvider?.canDelete ? handleFolderDelete : undefined
                }
                onLoadMore={loadMore}
                hasMore={hasMore}
                isLoadingMore={isLoadingMore}
                linkedMediaIds={!isExternal ? linkedMediaIds : undefined}
                onRefetch={refetch}
              />
            )}
          </div>
        </div>

        {/* --- Upload Modal --- */}
        <UploadModal
          isOpen={isUploadOpen}
          queue={uploadQueue}
          isDragging={isDragging}
          selectedFolder={uploadFolder}
          folders={folders}
          maxFileSizeBytes={currentProvider?.maxFileSizeBytes ?? null}
          onFolderChange={setUploadFolder}
          onCreateFolder={inlineCreateFolder}
          isCreatingFolder={createFolder.isPending}
          startFolder={currentFolder}
          loadFolders={loadSubFolders}
          onClose={resetUpload}
          onBackground={() => setIsUploadOpen(false)}
          onFileSelect={
            uploadDisabled
              ? () => {}
              : (files) => processFiles(files, uploadFolder)
          }
          onDragOver={uploadDisabled ? () => {} : handleDragOver}
          onDragLeave={uploadDisabled ? () => {} : handleDragLeave}
          onDrop={
            uploadDisabled ? () => {} : (e) => handleDrop(e, uploadFolder)
          }
        />

        {/* --- New Folder Modal --- */}
        <FolderModal
          isOpen={isNewFolderOpen}
          mode="create"
          parentLabel={
            currentFolder
              ? `${m.media_folder_parent()}: /${currentFolder}`
              : `${m.media_folder_parent()}: /`
          }
          onClose={() => setIsNewFolderOpen(false)}
          onSubmit={(name) => {
            createFolder.mutate(
              { name, parent: currentFolder },
              {
                onSettled: () => setIsNewFolderOpen(false),
              },
            );
          }}
          isSubmitting={createFolder.isPending}
        />

        {/* --- Rename Folder Modal --- */}
        <FolderModal
          isOpen={!!renameFolderTarget}
          mode="rename"
          initialName={renameFolderTarget?.name ?? ""}
          onClose={() => setRenameFolderTarget(null)}
          onSubmit={(name) => {
            if (!renameFolderTarget) return;
            renameFolder.mutate(
              { key: renameFolderTarget.key, name },
              { onSettled: () => setRenameFolderTarget(null) },
            );
          }}
          isSubmitting={renameFolder.isPending}
        />

        {/* --- Delete Confirmation Modal --- */}
        <ConfirmationModal
          isOpen={!!deleteTarget}
          onClose={cancelDelete}
          onConfirm={() => confirmDelete()}
          title={m.media_delete_confirm_title()}
          message={confirmMessage}
          confirmLabel={m.media_delete_confirm_btn()}
          isDanger={true}
          isLoading={isDeleting}
        />

        {/* --- Move Modal --- */}
        <MoveModal
          isOpen={isMoveOpen}
          fileCount={moveFileKeys.length}
          skippedFolderCount={moveSkippedFolderCount}
          folders={folders}
          currentFolder={currentFolder}
          onCreateFolder={inlineCreateFolder}
          isCreatingFolder={createFolder.isPending}
          startFolder={currentFolder}
          loadFolders={loadSubFolders}
          onSubmit={handleBatchMoveSubmit}
          onClose={() => setIsMoveOpen(false)}
          isSubmitting={moveFiles.isPending}
        />

        {/* --- Preview Modal --- */}
        <MediaPreviewModal
          asset={previewAsset}
          onClose={() => setPreviewAsset(null)}
          onUpdateName={
            currentProvider?.canRename !== false
              ? async (key, name) => {
                  const result = await updateAsset.mutateAsync({
                    data: { key, name },
                  });
                  return !result.error;
                }
              : undefined
          }
          onMove={
            currentProvider?.canMove !== false
              ? async (key, targetFolder) => {
                  const result = await moveFile.mutateAsync({
                    key,
                    targetFolder,
                  });
                  return !result.error;
                }
              : undefined
          }
          onDelete={
            currentProvider?.canDelete
              ? async (key) => {
                  const allowed = requestDelete([key]);
                  if (allowed.length > 0) confirmDelete(allowed);
                }
              : undefined
          }
          folders={folders}
          currentFolder={currentFolder}
          copyFormat={copyFormat}
          onCreateFolder={inlineCreateFolder}
          isCreatingFolder={createFolder.isPending}
          startFolder={currentFolder}
          loadFolders={loadSubFolders}
        />
      </div>
    );
  }

  return (
    <div className={isFlare ? "flare-admin-page" : "space-y-8 pb-20"}>
      {/* Header Section */}
      {isFlare ? (
        <FlareAdminHeader
          title={m.media_title()}
          count={m.admin_items_count({
            count: mediaItems.length + folders.length,
          })}
          description={m.media_stats_assets({
            count: mediaItems.length,
            size: formatBytes(totalMediaSize ?? 0),
          })}
          actions={
            <Button
              onClick={() => setIsUploadOpen(true)}
              disabled={uploadDisabled}
              title={
                uploadDisabled
                  ? m.media_upload_disabled_by_image_hosting_desc()
                  : undefined
              }
            >
              <Plus size={16} />
              {m.media_upload_btn()}
            </Button>
          }
        />
      ) : (
        <div className="flex justify-between items-end gap-4 animate-in fade-in slide-in-from-bottom-4 duration-1000 fill-mode-both border-b border-border/30 pb-6">
          <div className="space-y-1 min-w-0">
            <h1 className="text-2xl md:text-3xl font-serif font-medium tracking-tight">
              {m.media_title()}
            </h1>
            <div className="flex items-center gap-2">
              <p className="text-[10px] md:text-xs font-mono text-muted-foreground uppercase tracking-widest">
                {m.media_stats_assets({
                  count: mediaItems.length,
                  size: formatBytes(totalMediaSize ?? 0),
                })}
              </p>
            </div>
          </div>
          <Button
            onClick={() => setIsUploadOpen(true)}
            disabled={uploadDisabled}
            title={
              uploadDisabled
                ? m.media_upload_disabled_by_image_hosting_desc()
                : undefined
            }
            className="h-9 md:h-10 px-4 md:px-6 text-[10px] md:text-[11px] uppercase tracking-[0.2em] font-medium rounded-none gap-2 bg-foreground text-background hover:bg-foreground/90 transition-all border border-foreground disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-foreground shrink-0"
          >
            <Plus size={14} />
            <span className="hidden sm:inline">{m.media_upload_btn()}</span>
          </Button>
        </div>
      )}

      {/* Provider Selector */}
      <ProviderSelector
        providers={providers}
        currentId={currentProviderId}
        onSelect={setProvider}
      />

      {/* Breadcrumb */}
      <nav
        aria-label="breadcrumb"
        className={
          isFlare
            ? "flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-card p-3 text-sm"
            : "flex items-center gap-1 flex-wrap text-xs font-mono uppercase tracking-widest"
        }
      >
        <button
          type="button"
          onClick={() => setFolder("")}
          className={`flex items-center gap-1.5 py-1 px-2 transition-colors ${
            currentFolder
              ? "text-muted-foreground hover:text-foreground"
              : "text-foreground font-bold"
          }`}
        >
          <Home size={12} strokeWidth={1.5} />
          {m.media_breadcrumb_root()}
        </button>
        {breadcrumbs.map((crumb) => (
          <span key={crumb.path} className="flex items-center gap-1">
            <ChevronRight size={12} className="text-muted-foreground/40" />
            <button
              type="button"
              onClick={() => setFolder(crumb.path)}
              className={`py-1 px-2 transition-colors ${
                crumb.path === currentFolder
                  ? "text-foreground font-bold"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {crumb.label}
            </button>
          </span>
        ))}
        {currentFolder && (
          <span className="flex items-center gap-1 ml-2 text-[9px] text-muted-foreground/50">
            <Folder size={10} />
          </span>
        )}
      </nav>

      <div
        className={
          isFlare
            ? "space-y-5 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-6"
            : "animate-in fade-in duration-1000 delay-100 fill-mode-both space-y-8"
        }
      >
        {/* Toolbar */}
        <MediaToolbar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          unusedOnly={unusedOnly}
          onUnusedOnlyChange={setUnusedOnly}
          view={view}
          onViewChange={setView}
          sortBy={sortBy}
          sortDir={sortDir}
          onSortChange={setSort}
          copyFormat={copyFormat}
          onCopyFormatChange={setCopyFormat}
          selectedCount={selectedIds.size}
          totalCount={mediaItems.length + folders.length}
          searching={isSearching}
          onSelectAll={selectAll}
          onDelete={handleDeleteRequest}
          onNewFolder={
            currentProvider?.canCreateFolder
              ? () => setIsNewFolderOpen(true)
              : undefined
          }
          onMove={
            currentProvider?.canMove !== false
              ? () => setIsMoveOpen(true)
              : undefined
          }
          canMoveFiles={canMoveBatch}
          selectedKeys={selectedIds}
          mediaItems={mediaItems}
          canDelete={currentProvider?.canDelete ?? false}
        />

        {/* Content */}
        {isFlare && externalError ? (
          <FlareAdminState
            error
            title={m.media_empty_provider()}
            description={externalError}
            action={
              <Button variant="outline" onClick={() => void refetch()}>
                {m.error_retry()}
              </Button>
            }
          />
        ) : null}
        {isPending ? (
          isFlare ? (
            <div
              className={
                view === "grid"
                  ? "grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4"
                  : "flare-admin-list"
              }
              role="status"
              aria-label={m.media_grid_loading()}
              aria-busy="true"
            >
              {Array.from({ length: 8 }).map((_, i) =>
                view === "grid" ? (
                  <div
                    key={i}
                    className="min-w-0 animate-pulse rounded-xl border border-border/60 bg-card p-3 shadow-sm sm:p-4"
                  >
                    <div className="mb-2 h-5 w-16 rounded bg-muted" />
                    <div className="aspect-square w-full rounded-lg bg-muted/60" />
                    <div className="mt-3 h-4 w-3/4 rounded bg-muted" />
                    <div className="mt-2 h-3 w-1/2 rounded bg-muted/70" />
                    <div className="mt-3 h-9 w-24 rounded-lg bg-muted/60" />
                  </div>
                ) : (
                  <div
                    key={i}
                    className="flare-admin-list-row flare-media-row animate-pulse"
                  >
                    <div className="size-5 rounded bg-muted" />
                    <div className="size-12 rounded-lg bg-muted/60" />
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="h-4 w-1/2 rounded bg-muted" />
                      <div className="h-3 w-1/3 rounded bg-muted/70" />
                    </div>
                    <div className="h-9 w-20 rounded-lg bg-muted/60" />
                  </div>
                ),
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="flex animate-pulse flex-col space-y-4">
                  <div className="aspect-square rounded-none bg-muted" />
                  <div className="space-y-2 px-1">
                    <div className="h-3 w-3/4 rounded-none bg-muted" />
                    <div className="flex justify-between">
                      <div className="h-2 w-1/4 rounded-none bg-muted opacity-50" />
                      <div className="h-2 w-1/4 rounded-none bg-muted opacity-50" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : isFlare &&
          externalError &&
          !mediaItems.length &&
          !folders.length ? null : !isFlare &&
          mediaItems.length === 0 &&
          folders.length === 0 &&
          isExternal ? (
          <div className="flex flex-col items-center justify-center py-20 text-center max-w-lg mx-auto">
            {externalError ? (
              <>
                <p className="text-xs font-mono text-destructive break-all leading-relaxed">
                  {externalError}
                </p>
                <p className="text-[10px] text-muted-foreground mt-2">
                  {m.media_empty_provider()}
                </p>
              </>
            ) : (
              <p className="text-xs font-mono uppercase tracking-widest text-muted-foreground">
                {m.media_empty_provider()}
              </p>
            )}
          </div>
        ) : view === "table" ? (
          <MediaTable
            media={mediaItems}
            folders={folders}
            selectedIds={selectedIds}
            onToggleSelect={toggleSelection}
            onPreview={setPreviewAsset}
            onOpenFolder={setFolder}
            onRenameFolder={
              currentProvider?.canCreateFolder
                ? setRenameFolderTarget
                : undefined
            }
            onDeleteFolder={
              currentProvider?.canDelete ? handleFolderDelete : undefined
            }
            onRenameFile={
              currentProvider?.canRename !== false ? setPreviewAsset : undefined
            }
            onDeleteFile={
              currentProvider?.canDelete ? handleFileDelete : undefined
            }
            onLoadMore={loadMore}
            hasMore={hasMore}
            isLoadingMore={isLoadingMore}
            onRefetch={refetch}
          />
        ) : (
          <MediaGrid
            media={mediaItems}
            folders={folders}
            selectedIds={selectedIds}
            onToggleSelect={toggleSelection}
            onPreview={setPreviewAsset}
            onOpenFolder={setFolder}
            onRenameFolder={
              currentProvider?.canCreateFolder
                ? setRenameFolderTarget
                : undefined
            }
            onDeleteFolder={
              currentProvider?.canDelete ? handleFolderDelete : undefined
            }
            onLoadMore={loadMore}
            hasMore={hasMore}
            isLoadingMore={isLoadingMore}
            linkedMediaIds={!isExternal ? linkedMediaIds : undefined}
            onRefetch={refetch}
          />
        )}
      </div>

      {/* --- Upload Modal --- */}
      <UploadModal
        isOpen={isUploadOpen}
        queue={uploadQueue}
        isDragging={isDragging}
        selectedFolder={uploadFolder}
        folders={folders}
        maxFileSizeBytes={currentProvider?.maxFileSizeBytes ?? null}
        onFolderChange={setUploadFolder}
        onCreateFolder={inlineCreateFolder}
        isCreatingFolder={createFolder.isPending}
        startFolder={currentFolder}
        loadFolders={loadSubFolders}
        onClose={resetUpload}
        onBackground={() => setIsUploadOpen(false)}
        onFileSelect={
          uploadDisabled
            ? () => {}
            : (files) => processFiles(files, uploadFolder)
        }
        onDragOver={uploadDisabled ? () => {} : handleDragOver}
        onDragLeave={uploadDisabled ? () => {} : handleDragLeave}
        onDrop={uploadDisabled ? () => {} : (e) => handleDrop(e, uploadFolder)}
      />

      {/* --- New Folder Modal --- */}
      <FolderModal
        isOpen={isNewFolderOpen}
        mode="create"
        parentLabel={
          currentFolder
            ? `${m.media_folder_parent()}: /${currentFolder}`
            : `${m.media_folder_parent()}: /`
        }
        onClose={() => setIsNewFolderOpen(false)}
        onSubmit={(name) => {
          createFolder.mutate(
            { name, parent: currentFolder },
            {
              onSuccess: (result) => {
                if (isFlare && !result.error) setIsNewFolderOpen(false);
              },
              onSettled: () => {
                if (!isFlare) setIsNewFolderOpen(false);
              },
            },
          );
        }}
        isSubmitting={createFolder.isPending}
      />

      {/* --- Rename Folder Modal --- */}
      <FolderModal
        isOpen={!!renameFolderTarget}
        mode="rename"
        initialName={renameFolderTarget?.name ?? ""}
        onClose={() => setRenameFolderTarget(null)}
        onSubmit={(name) => {
          if (!renameFolderTarget) return;
          renameFolder.mutate(
            { key: renameFolderTarget.key, name },
            {
              onSuccess: (result) => {
                if (isFlare && !result.error) setRenameFolderTarget(null);
              },
              onSettled: () => {
                if (!isFlare) setRenameFolderTarget(null);
              },
            },
          );
        }}
        isSubmitting={renameFolder.isPending}
      />

      {/* --- Delete Confirmation Modal --- */}
      <ConfirmationModal
        isOpen={!!deleteTarget}
        onClose={cancelDelete}
        onConfirm={() => confirmDelete()}
        title={m.media_delete_confirm_title()}
        message={confirmMessage}
        confirmLabel={m.media_delete_confirm_btn()}
        isDanger={true}
        isLoading={isDeleting}
      />

      {/* --- Move Modal --- */}
      <MoveModal
        isOpen={isMoveOpen}
        fileCount={moveFileKeys.length}
        skippedFolderCount={moveSkippedFolderCount}
        folders={folders}
        currentFolder={currentFolder}
        onCreateFolder={inlineCreateFolder}
        isCreatingFolder={createFolder.isPending}
        startFolder={currentFolder}
        loadFolders={loadSubFolders}
        onSubmit={handleBatchMoveSubmit}
        onClose={() => setIsMoveOpen(false)}
        isSubmitting={moveFiles.isPending}
      />

      {/* --- Preview Modal --- */}
      <MediaPreviewModal
        asset={previewAsset}
        onClose={() => setPreviewAsset(null)}
        onUpdateName={
          currentProvider?.canRename !== false
            ? async (key, name) => {
                const result = await updateAsset.mutateAsync({
                  data: { key, name },
                });
                return !result.error;
              }
            : undefined
        }
        onMove={
          currentProvider?.canMove !== false
            ? async (key, targetFolder) => {
                const result = await moveFile.mutateAsync({
                  key,
                  targetFolder,
                });
                return !result.error;
              }
            : undefined
        }
        onDelete={
          currentProvider?.canDelete
            ? isFlare
              ? deleteFromPreview
              : async (key) => {
                  const allowed = requestDelete([key]);
                  if (allowed.length > 0) confirmDelete(allowed);
                }
            : undefined
        }
        folders={folders}
        currentFolder={currentFolder}
        copyFormat={copyFormat}
        onCreateFolder={inlineCreateFolder}
        isCreatingFolder={createFolder.isPending}
        startFolder={currentFolder}
        loadFolders={loadSubFolders}
      />
    </div>
  );
}
