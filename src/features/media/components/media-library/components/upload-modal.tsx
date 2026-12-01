import { ClientOnly } from "@tanstack/react-router";
import { FolderInput, Loader2, X } from "lucide-react";
import type React from "react";
import { useRef } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { FlareDialog } from "@/components/ui/flare-dialog";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import type { MediaFolder, UploadItem } from "../types";
import { FolderDropdown } from "./folder-dropdown";

interface UploadModalProps {
  isOpen: boolean;
  queue: Array<UploadItem>;
  isDragging: boolean;
  selectedFolder?: string;
  folders?: MediaFolder[];
  /** 当前渠道上传大小上限（字节）；null = 无固定上限 */
  maxFileSizeBytes?: number | null;
  onFolderChange?: (folder: string) => void;
  /** 内联新建文件夹：成功返回新文件夹 key，失败返回 falsy */
  onCreateFolder?: (
    name: string,
    parent: string,
  ) => Promise<string | undefined>;
  isCreatingFolder?: boolean;
  startFolder?: string;
  loadFolders?: (folder: string) => Promise<MediaFolder[]>;
  onClose: () => void;
  onBackground: () => void;
  onFileSelect: (files: Array<File>) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
}

function UploadModalInternal({
  isOpen,
  queue,
  isDragging,
  selectedFolder,
  folders = [],
  maxFileSizeBytes = null,
  onFolderChange,
  onCreateFolder,
  isCreatingFolder,
  startFolder,
  loadFolders,
  onClose,
  onBackground,
  onFileSelect,
  onDragOver,
  onDragLeave,
  onDrop,
}: UploadModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const limitMb =
    maxFileSizeBytes !== null
      ? Math.round(maxFileSizeBytes / 1024 / 1024)
      : null;

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files.length > 0) {
      onFileSelect(Array.from(event.target.files));
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleFolderInputChange = (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    if (event.target.files && event.target.files.length > 0) {
      onFileSelect(Array.from(event.target.files));
    }
    if (folderInputRef.current) folderInputRef.current.value = "";
  };

  const isAllComplete =
    queue.length > 0 &&
    queue.every((i) => i.status === "COMPLETE" || i.status === "ERROR");
  const hasErrors = queue.some((i) => i.status === "ERROR");

  const folderSelector = onFolderChange ? (
    <FolderDropdown
      value={selectedFolder ?? ""}
      folders={folders}
      labelPrefix={m.media_upload_target_folder()}
      onChange={(folder) => onFolderChange(folder)}
      onCreateFolder={onCreateFolder}
      isCreatingFolder={isCreatingFolder}
      startFolder={startFolder}
      loadFolders={loadFolders}
    />
  ) : null;

  if (isFlare)
    return (
      <FlareDialog
        open={isOpen}
        onClose={onClose}
        title={m.media_upload_modal_title()}
      >
        <div className="space-y-5">
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleInputChange}
            className="hidden"
            multiple
          />
          <input
            type="file"
            ref={folderInputRef}
            onChange={handleFolderInputChange}
            className="hidden"
            multiple
            // @ts-expect-error webkitdirectory is supported by desktop browsers.
            webkitdirectory=""
          />
          {folderSelector}
          <div className="space-y-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => folderInputRef.current?.click()}
              className="w-full"
            >
              <FolderInput size={16} />
              {m.media_upload_btn_choose_folder()}
            </Button>
            <p className="text-sm leading-6 text-muted-foreground">
              {m.media_upload_folder_preserve_hint()}
            </p>
          </div>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            className={cn(
              "flex min-h-40 w-full flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-4 py-6 text-center focus-visible:outline-2 focus-visible:outline-primary",
              isDragging
                ? "border-primary bg-primary/10"
                : "border-border bg-muted/30 hover:border-primary/50",
            )}
          >
            <span className="text-base font-medium">
              {isDragging
                ? m.media_upload_drop_release()
                : m.media_upload_drop_here()}
            </span>
            <span className="text-sm leading-6 text-muted-foreground">
              {limitMb !== null
                ? m.media_upload_support_any_file_limited({
                    limit: String(limitMb),
                  })
                : m.media_upload_support_any_file()}
            </span>
            {limitMb !== null ? (
              <span className="text-sm text-destructive">
                {m.media_upload_oversize_hint()}
              </span>
            ) : null}
          </button>
          {queue.length ? (
            <section
              className="space-y-3"
              aria-label={m.media_upload_queue({ count: queue.length })}
            >
              <h3 className="text-sm font-semibold">
                {m.media_upload_queue({ count: queue.length })}
              </h3>
              <ul className="space-y-3">
                {queue.map((item) => (
                  <li
                    key={item.id}
                    className="space-y-2 rounded-xl border border-border p-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2 text-sm">
                      <span className="min-w-0 flex-1 break-all font-medium">
                        {item.name}
                      </span>
                      <span className="shrink-0 text-muted-foreground">
                        {item.size}
                      </span>
                    </div>
                    <progress
                      max={100}
                      value={item.progress}
                      aria-label={item.name}
                      className="block h-2 w-full overflow-hidden rounded-full accent-primary"
                    />
                    <p
                      className={cn(
                        "flex items-center gap-2 text-sm",
                        item.status === "ERROR"
                          ? "text-destructive"
                          : "text-muted-foreground",
                      )}
                    >
                      {item.status === "UPLOADING" ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : null}
                      {item.status === "COMPLETE"
                        ? m.media_upload_status_complete()
                        : item.status === "ERROR"
                          ? m.media_upload_status_error()
                          : item.status === "UPLOADING"
                            ? m.media_upload_status_uploading()
                            : m.media_upload_status_waiting()}
                    </p>
                    {item.log ? (
                      <p className="break-words text-sm leading-6 text-muted-foreground">
                        {item.log.replace(/^>\s*/, "")}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2 border-t border-border/60 pt-4">
            {queue.length > 0 && !isAllComplete ? (
              <Button type="button" variant="outline" onClick={onBackground}>
                {m.media_upload_btn_background()}
              </Button>
            ) : null}
            <Button
              type="button"
              onClick={onClose}
              variant={isAllComplete && hasErrors ? "destructive" : "default"}
            >
              {isAllComplete
                ? hasErrors
                  ? m.media_upload_btn_confirm_errors()
                  : m.media_upload_btn_complete()
                : m.media_upload_btn_cancel()}
            </Button>
          </div>
        </div>
      </FlareDialog>
    );

  if (isFuwari) {
    return createPortal(
      <div
        className={`fixed inset-0 z-100 flex items-center justify-center p-4 md:p-6 transition-all duration-300 ${
          isOpen
            ? "opacity-100 pointer-events-auto"
            : "opacity-0 pointer-events-none"
        }`}
      >
        {/* Backdrop */}
        <div
          className="absolute inset-0 bg-black/30 backdrop-blur-sm dark:bg-black/40"
          onClick={onClose}
        />

        {/* Modal Content */}
        <div
          className={`
            relative w-full max-w-md fuwari-card-base shadow-2xl
            flex flex-col transform transition-all duration-300 max-h-[85vh]
            ${isOpen ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0"}
          `}
        >
          {/* Header */}
          <div className="px-6 pt-6 pb-4 flex items-start justify-between shrink-0">
            <h2 className="text-lg font-bold fuwari-text-90">
              {m.media_upload_modal_title()}
            </h2>
            <button
              onClick={onClose}
              className="p-2 -mr-2 fuwari-text-50 hover:text-(--fuwari-primary) transition-colors"
            >
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>

          <input
            type="file"
            ref={fileInputRef}
            onChange={handleInputChange}
            className="hidden"
            multiple
          />
          <input
            type="file"
            ref={folderInputRef}
            onChange={handleFolderInputChange}
            className="hidden"
            multiple
            // @ts-expect-error webkitdirectory 为非标准属性
            webkitdirectory=""
          />

          {/* Body */}
          <div className="px-6 space-y-5 overflow-y-auto custom-scrollbar flex-1 min-h-0 pb-2">
            {/* Folder Selector */}
            {folderSelector}

            {/* Choose Folder */}
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="w-full flex items-center justify-center gap-2 fuwari-btn-regular rounded-xl px-3 py-2.5 hover:border-(--fuwari-primary)/50 transition-colors text-sm fuwari-text-75"
              >
                <FolderInput
                  size={14}
                  strokeWidth={1.5}
                  className="fuwari-text-50 shrink-0"
                />
                {m.media_upload_btn_choose_folder()}
              </button>
              <p className="text-xs fuwari-text-50">
                {m.media_upload_folder_preserve_hint()}
              </p>
            </div>

            {/* Drop Zone */}
            <div
              onClick={() => fileInputRef.current?.click()}
              onDragOver={onDragOver}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
              className={cn(
                "relative border border-dashed rounded-2xl py-10 px-6 flex flex-col items-center justify-center cursor-pointer transition-all duration-300",
                isDragging
                  ? "border-(--fuwari-primary) bg-(--fuwari-primary)/10"
                  : "border-(--fuwari-input-border) hover:border-(--fuwari-primary)/50 hover:bg-(--fuwari-primary)/5",
              )}
            >
              <div className="text-center space-y-2">
                <p className="text-sm sm:text-base font-medium fuwari-text-90">
                  {isDragging
                    ? m.media_upload_drop_release()
                    : m.media_upload_drop_here()}
                </p>
                <p className="text-xs sm:text-sm fuwari-text-50">
                  {limitMb !== null
                    ? m.media_upload_support_any_file_limited({
                        limit: String(limitMb),
                      })
                    : m.media_upload_support_any_file()}
                </p>
                {limitMb !== null && (
                  <p className="text-xs text-red-500 max-w-xs mx-auto">
                    {m.media_upload_oversize_hint()}
                  </p>
                )}
              </div>
            </div>

            {/* Queue List */}
            {queue.length > 0 && (
              <div className="space-y-4">
                <div className="flex items-center justify-between border-b border-(--fuwari-input-border) pb-2">
                  <span className="text-sm fuwari-text-50">
                    {m.media_upload_queue({ count: queue.length })}
                  </span>
                </div>

                <div className="space-y-2">
                  {queue.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-(--fuwari-input-border) bg-(--fuwari-input-bg) p-3 flex flex-col gap-2"
                    >
                      <div className="flex justify-between items-center text-xs sm:text-sm">
                        <span className="truncate max-w-40 fuwari-text-90 font-medium">
                          {item.name}
                        </span>
                        <span className="fuwari-text-50">{item.size}</span>
                      </div>

                      {/* Progress Bar */}
                      <div className="relative h-1.5 w-full rounded-full bg-(--fuwari-btn-regular-bg) overflow-hidden">
                        <div
                          className={cn(
                            "absolute top-0 left-0 h-full rounded-full transition-all duration-300",
                            item.status === "COMPLETE"
                              ? "bg-emerald-500"
                              : item.status === "ERROR"
                                ? "bg-red-500"
                                : "bg-(--fuwari-primary)",
                          )}
                          style={{ width: `${item.progress}%` }}
                        />
                      </div>

                      <div className="flex justify-between items-center text-xs sm:text-sm mt-1">
                        <div className="flex items-center gap-2">
                          {item.status === "UPLOADING" && (
                            <Loader2
                              size={12}
                              className="animate-spin text-(--fuwari-primary)"
                            />
                          )}
                          <span
                            className={cn(
                              item.status === "ERROR"
                                ? "text-red-500"
                                : item.status === "COMPLETE"
                                  ? "text-emerald-500"
                                  : "fuwari-text-50",
                            )}
                          >
                            {item.status === "COMPLETE"
                              ? m.media_upload_status_complete()
                              : item.status === "ERROR"
                                ? m.media_upload_status_error()
                                : item.status === "UPLOADING"
                                  ? m.media_upload_status_uploading()
                                  : m.media_upload_status_waiting()}
                          </span>
                        </div>
                        {item.log && (
                          <span
                            className={cn(
                              "max-w-37.5 truncate",
                              item.status === "ERROR"
                                ? "text-red-500/80"
                                : "fuwari-text-30",
                            )}
                          >
                            {item.log.replace(/^>\s*/, "")}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="px-6 pb-6 pt-4 flex justify-end gap-2 shrink-0">
            {queue.length > 0 && !isAllComplete && (
              <Button variant="ghost" onClick={onBackground}>
                {m.media_upload_btn_background()}
              </Button>
            )}

            {isAllComplete ? (
              <Button
                onClick={onClose}
                variant={hasErrors ? "destructive" : "default"}
              >
                {hasErrors
                  ? m.media_upload_btn_confirm_errors()
                  : m.media_upload_btn_complete()}
              </Button>
            ) : (
              <Button variant="ghost" onClick={onClose}>
                {m.media_upload_btn_cancel()}
              </Button>
            )}
          </div>
        </div>
      </div>,
      document.body,
    );
  }

  return createPortal(
    <div
      className={`fixed inset-0 z-100 flex items-center justify-center p-4 md:p-6 transition-all duration-300 ${
        isOpen
          ? "opacity-100 pointer-events-auto"
          : "opacity-0 pointer-events-none"
      }`}
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-background/90 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal Content */}
      <div
        className={`
          relative w-full max-w-md bg-background border border-border/30
          flex flex-col transform transition-all duration-300 max-h-[85vh]
          ${isOpen ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0"}
        `}
      >
        {/* Header */}
        <div className="px-6 pt-8 pb-4 flex items-start justify-between shrink-0">
          <div className="space-y-2">
            <p className="text-xs font-mono uppercase tracking-widest text-muted-foreground/60">
              [ {m.media_upload_modal_tag()} ]
            </p>
            <h2 className="text-2xl font-serif font-medium text-foreground">
              {m.media_upload_modal_title()}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-2 -mr-2 text-muted-foreground/50 hover:text-foreground transition-colors"
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <input
          type="file"
          ref={fileInputRef}
          onChange={handleInputChange}
          className="hidden"
          multiple
        />
        <input
          type="file"
          ref={folderInputRef}
          onChange={handleFolderInputChange}
          className="hidden"
          multiple
          // @ts-expect-error webkitdirectory 为非标准属性
          webkitdirectory=""
        />

        {/* Body */}
        <div className="px-6 space-y-6 overflow-y-auto custom-scrollbar flex-1 min-h-0 pb-2">
          {/* Folder Selector */}
          {folderSelector}

          {/* Choose Folder */}
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="w-full flex items-center justify-center gap-2 border border-border/30 bg-muted/5 px-3 py-2 hover:bg-muted/10 transition-colors text-xs font-mono uppercase tracking-widest text-muted-foreground hover:text-foreground"
            >
              <FolderInput size={12} className="shrink-0" />
              {m.media_upload_btn_choose_folder()}
            </button>
            <p className="text-xs font-mono text-muted-foreground/60">
              {m.media_upload_folder_preserve_hint()}
            </p>
          </div>

          {/* Drop Zone */}
          <div
            onClick={() => fileInputRef.current?.click()}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            className={`
              relative border border-dashed py-8 px-6 flex flex-col items-center justify-center cursor-pointer transition-all duration-300
              ${
                isDragging
                  ? "border-foreground bg-accent/20"
                  : "border-border/50 hover:border-foreground/50 hover:bg-accent/5"
              }
            `}
          >
            <div className="text-center space-y-2">
              <p className="text-xs font-mono uppercase tracking-widest text-foreground">
                {isDragging
                  ? m.media_upload_drop_release()
                  : m.media_upload_drop_here()}
              </p>
              <p className="text-xs font-mono text-muted-foreground/60">
                {limitMb !== null
                  ? m.media_upload_support_any_file_limited({
                      limit: String(limitMb),
                    })
                  : m.media_upload_support_any_file()}
              </p>
              {limitMb !== null && (
                <p className="text-xs text-red-500 max-w-xs mx-auto">
                  {m.media_upload_oversize_hint()}
                </p>
              )}
            </div>
          </div>

          {/* Queue List */}
          {queue.length > 0 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-border/30 pb-2">
                <span className="text-xs font-mono uppercase tracking-widest text-muted-foreground/60">
                  {m.media_upload_queue({ count: queue.length })}
                </span>
              </div>

              <div className="space-y-2">
                {queue.map((item) => (
                  <div
                    key={item.id}
                    className="group bg-background p-3 border border-border/30 flex flex-col gap-2 transition-all hover:border-border/60"
                  >
                    <div className="flex justify-between items-center text-xs font-mono">
                      <span className="truncate max-w-40 text-foreground font-medium">
                        {item.name}
                      </span>
                      <span className="text-muted-foreground/70">
                        {item.size}
                      </span>
                    </div>

                    {/* Progress Bar */}
                    <div className="relative h-1 w-full bg-muted/30 overflow-hidden">
                      <div
                        className={`absolute top-0 left-0 h-full transition-all duration-300 ${
                          item.status === "COMPLETE"
                            ? "bg-emerald-500"
                            : item.status === "ERROR"
                              ? "bg-destructive"
                              : "bg-foreground"
                        }`}
                        style={{ width: `${item.progress}%` }}
                      />
                    </div>

                    <div className="flex justify-between items-center text-xs font-mono tracking-widest mt-1">
                      <div className="flex items-center gap-2">
                        {item.status === "UPLOADING" && (
                          <Loader2
                            size={10}
                            className="animate-spin text-foreground"
                          />
                        )}
                        <span
                          className={`uppercase ${
                            item.status === "ERROR"
                              ? "text-destructive"
                              : item.status === "COMPLETE"
                                ? "text-emerald-500"
                                : "text-muted-foreground/70"
                          }`}
                        >
                          {item.status === "COMPLETE"
                            ? m.media_upload_status_complete()
                            : item.status === "ERROR"
                              ? m.media_upload_status_error()
                              : item.status === "UPLOADING"
                                ? m.media_upload_status_uploading()
                                : m.media_upload_status_waiting()}
                        </span>
                      </div>
                      {item.log && (
                        <span
                          className={`max-w-37.5 truncate normal-case tracking-normal ${item.status === "ERROR" ? "text-destructive/80" : "text-muted-foreground/50"}`}
                        >
                          {item.log.replace(/^>\s*/, "")}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-6 pb-6 pt-4 flex justify-end gap-3 shrink-0">
          {queue.length > 0 && !isAllComplete && (
            <button
              onClick={onBackground}
              className="px-4 py-2.5 text-xs font-mono uppercase tracking-widest text-muted-foreground/60 hover:text-foreground transition-colors"
            >
              {m.media_upload_btn_background()}
            </button>
          )}

          {isAllComplete ? (
            <button
              onClick={onClose}
              className={`
                px-6 py-2.5 text-xs font-mono uppercase tracking-widest transition-all
                ${
                  hasErrors
                    ? "bg-destructive text-destructive-foreground hover:opacity-80"
                    : "bg-foreground text-background hover:opacity-80"
                }
              `}
            >
              {hasErrors
                ? m.media_upload_btn_confirm_errors()
                : m.media_upload_btn_complete()}
            </button>
          ) : (
            <button
              onClick={onClose}
              className="px-4 py-2.5 text-xs font-mono uppercase tracking-widest text-muted-foreground/60 hover:text-foreground transition-colors"
            >
              {m.media_upload_btn_cancel()}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function UploadModal(props: UploadModalProps) {
  return (
    <ClientOnly>
      <UploadModalInternal {...props} />
    </ClientOnly>
  );
}
