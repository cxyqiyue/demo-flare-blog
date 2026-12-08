import { Select } from "@/components/ui/select";
import { standardSchemaResolver } from "@hookform/resolvers/standard-schema";
import { ClientOnly } from "@tanstack/react-router";
import { Loader2, X } from "lucide-react";
import type { ComponentProps } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FlareDialog } from "@/components/ui/flare-dialog";
import { Input } from "@/components/ui/input";
import type {
  CreateBookmarkFormValues,
  CreateFolderFormValues,
  CreateSearchEngineFormValues,
  NavigationPublicData,
} from "@/features/navigation/navigation.schema";
import {
  createBookmarkInputSchema,
  createFolderInputSchema,
  createSearchEngineInputSchema,
} from "@/features/navigation/navigation.schema";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";

// ==================== Modal Shell ====================

interface ModalShellProps {
  title: string;
  description?: string;
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
}

const ModalShellInternal = ({
  title,
  description,
  isOpen,
  onClose,
  children,
}: ModalShellProps) => {
  if (isFlare)
    return (
      <FlareDialog
        open={isOpen}
        onClose={onClose}
        title={title}
        description={description}
      >
        {children}
      </FlareDialog>
    );
  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        className={cn(
          "fixed inset-0 backdrop-blur-sm animate-in fade-in duration-200",
          isFuwari ? "bg-black/30 dark:bg-black/40" : "bg-background/80",
        )}
        onClick={onClose}
      />
      <div
        className={cn(
          "relative max-w-md w-full mx-4 max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-200",
          isFuwari
            ? "fuwari-card-base p-5 sm:p-6 shadow-2xl"
            : "bg-background border border-border/30 p-6 md:p-8 shadow-lg",
        )}
      >
        <button
          onClick={onClose}
          className={cn(
            "absolute right-4 top-4 transition-colors",
            isFuwari
              ? "fuwari-text-50 hover:text-(--fuwari-primary)"
              : "text-muted-foreground/50 hover:text-foreground",
          )}
        >
          <X size={16} strokeWidth={1.5} />
        </button>
        <h3
          className={cn(
            "text-xl mb-2 pr-6",
            isFuwari ? "font-bold fuwari-text-90" : "font-serif font-medium",
          )}
        >
          {title}
        </h3>
        {description && (
          <p
            className={cn(
              "text-sm mb-5",
              isFuwari ? "fuwari-text-50" : "text-muted-foreground mb-6",
            )}
          >
            {description}
          </p>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
};

export function ModalShell(props: ModalShellProps) {
  return (
    <ClientOnly>
      <ModalShellInternal {...props} />
    </ClientOnly>
  );
}

function ModalField({
  label,
  placeholder,
  error,
  inputProps,
}: {
  label: string;
  placeholder?: string;
  error?: string;
  inputProps: ComponentProps<typeof Input>;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={isFlare ? id : undefined}
        className={cn(
          isFlare
            ? "text-sm font-medium text-foreground"
            : isFuwari
              ? "text-sm font-bold fuwari-text-75"
              : "text-xs font-mono text-muted-foreground uppercase tracking-wider",
        )}
      >
        {label}
      </label>
      <Input
        {...inputProps}
        id={isFlare ? id : inputProps.id}
        placeholder={placeholder}
        className={
          isFlare
            ? "w-full"
            : isFuwari
              ? "w-full"
              : "bg-transparent border-0 border-b border-border/50 text-base px-0 rounded-none focus-visible:ring-0 focus-visible:border-foreground transition-all shadow-none h-auto py-1.5 placeholder:text-muted-foreground/30"
        }
      />
      {error && (
        <p className="text-xs text-red-500">
          {isFuwari ? error : `! ${error}`}
        </p>
      )}
    </div>
  );
}

function ModalActions({
  onCancel,
  isSubmitting,
  submitLabel,
}: {
  onCancel: () => void;
  isSubmitting: boolean;
  submitLabel: string;
}) {
  return (
    <div className="flex justify-end gap-2 pt-4">
      <Button
        type="button"
        variant="ghost"
        onClick={onCancel}
        disabled={isSubmitting}
      >
        {m.friend_links_batch_cancel()}
      </Button>
      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? (
          <Loader2 size={12} className="animate-spin" />
        ) : (
          submitLabel
        )}
      </Button>
    </div>
  );
}

function useModalSession() {
  const activeRef = useRef(true);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);
  return activeRef;
}

// ==================== Engine Form Modal ====================

interface EngineFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (
    data: CreateSearchEngineFormValues,
    savedId?: number,
  ) => Promise<boolean | { id: number }>;
  isSubmitting?: boolean;
  initialData?: NavigationPublicData["engines"][number];
  /** 是否已有其它引擎（决定默认引擎选项） */
  hasExisting: boolean;
}

const EngineFormModalInternal = ({
  isOpen,
  onClose,
  onSubmit,
  isSubmitting = false,
  initialData,
  hasExisting,
}: EngineFormModalProps) => {
  const form = useForm<CreateSearchEngineFormValues>({
    resolver: standardSchemaResolver(createSearchEngineInputSchema(m)),
    defaultValues: {
      name: initialData?.name ?? "",
      urlTemplate: initialData?.urlTemplate ?? "",
      domain: initialData?.domain ?? "",
      iconUrl: initialData?.iconUrl ?? "",
      sortOrder: initialData?.sortOrder ?? 0,
      enabled: initialData?.enabled ?? true,
      isDefault: initialData?.isDefault ?? false,
    },
  });
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = form;

  const persistedIdRef = useRef(initialData?.id);
  const activeRef = useModalSession();
  const submittingRef = useRef(false);
  const busy = isSubmitting || form.formState.isSubmitting;
  const handleClose = () => {
    if (busy || submittingRef.current) return;
    reset();
    onClose();
  };

  const handleConfirm = async (data: CreateSearchEngineFormValues) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    const submitted = JSON.stringify(form.getValues());
    try {
      const success = await onSubmit(data, persistedIdRef.current);
      if (activeRef.current && typeof success === "object")
        persistedIdRef.current = success.id;
      if (
        activeRef.current &&
        success &&
        JSON.stringify(form.getValues()) === submitted
      ) {
        reset();
        onClose();
      }
    } finally {
      submittingRef.current = false;
    }
  };

  if (!isOpen) return null;

  return (
    <ModalShellInternal
      isOpen={isOpen}
      onClose={handleClose}
      title={
        initialData
          ? m.navigation_admin_engine_modal_edit()
          : m.navigation_admin_engine_modal_add()
      }
    >
      <form onSubmit={handleSubmit(handleConfirm)} className="space-y-4">
        <ModalField
          label={m.navigation_field_name()}
          error={errors.name?.message}
          inputProps={register("name")}
        />
        <ModalField
          label={m.navigation_field_url()}
          placeholder={m.navigation_field_url_ph({ query: "{query}" })}
          error={errors.urlTemplate?.message}
          inputProps={register("urlTemplate")}
        />
        <ModalField
          label={m.navigation_field_domain()}
          placeholder={m.navigation_field_domain_ph()}
          error={errors.domain?.message}
          inputProps={register("domain")}
        />
        <ModalField
          label={m.navigation_field_icon()}
          error={errors.iconUrl?.message}
          inputProps={{
            ...register("iconUrl"),
            placeholder: "https://example.com/icon.png",
          }}
        />
        <ModalField
          label="Sort"
          error={errors.sortOrder?.message}
          inputProps={{
            ...register("sortOrder", { valueAsNumber: true }),
            type: "number",
          }}
        />
        <div className="flex items-center gap-8 pt-1">
          <label className="flex items-center gap-2 cursor-pointer">
            <Checkbox {...register("enabled")} />
            <span
              className={cn(
                isFuwari
                  ? "text-sm fuwari-text-75"
                  : "text-xs font-mono text-muted-foreground uppercase tracking-wider",
              )}
            >
              {m.navigation_field_enabled()}
            </span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <Checkbox
              {...register("isDefault")}
              disabled={!hasExisting && !initialData?.isDefault}
            />
            <span
              className={cn(
                isFuwari
                  ? "text-sm fuwari-text-75"
                  : "text-xs font-mono text-muted-foreground uppercase tracking-wider",
              )}
            >
              {m.navigation_admin_engine_default()}
            </span>
          </label>
        </div>
        <ModalActions
          onCancel={handleClose}
          isSubmitting={busy}
          submitLabel={m.navigation_admin_edit()}
        />
      </form>
    </ModalShellInternal>
  );
};

export function EngineFormModal(props: EngineFormModalProps) {
  if (!props.isOpen) return null;
  return (
    <ClientOnly>
      <EngineFormModalInternal
        key={props.initialData?.id ?? "new"}
        {...props}
      />
    </ClientOnly>
  );
}

// ==================== Folder Form Modal ====================

interface FolderFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (
    data: CreateFolderFormValues,
    savedId?: number,
  ) => Promise<boolean | { id: number }>;
  isSubmitting?: boolean;
  initialData?: NavigationPublicData["folders"][number];
}

const FolderFormModalInternal = ({
  isOpen,
  onClose,
  onSubmit,
  isSubmitting = false,
  initialData,
}: FolderFormModalProps) => {
  const form = useForm<CreateFolderFormValues>({
    resolver: standardSchemaResolver(createFolderInputSchema(m)),
    defaultValues: {
      name: initialData?.name ?? "",
      sortOrder: initialData?.sortOrder ?? 0,
    },
  });
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = form;

  const persistedIdRef = useRef(initialData?.id);
  const activeRef = useModalSession();
  const submittingRef = useRef(false);
  const busy = isSubmitting || form.formState.isSubmitting;
  const handleClose = () => {
    if (busy || submittingRef.current) return;
    reset();
    onClose();
  };

  const handleConfirm = async (data: CreateFolderFormValues) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    const submitted = JSON.stringify(form.getValues());
    try {
      const success = await onSubmit(data, persistedIdRef.current);
      if (activeRef.current && typeof success === "object")
        persistedIdRef.current = success.id;
      if (
        activeRef.current &&
        success &&
        JSON.stringify(form.getValues()) === submitted
      ) {
        reset();
        onClose();
      }
    } finally {
      submittingRef.current = false;
    }
  };

  if (!isOpen) return null;

  return (
    <ModalShellInternal
      isOpen={isOpen}
      onClose={handleClose}
      title={
        initialData
          ? m.navigation_admin_folder_modal_edit()
          : m.navigation_admin_folder_modal_add()
      }
    >
      <form onSubmit={handleSubmit(handleConfirm)} className="space-y-4">
        <ModalField
          label={m.navigation_field_folder_name()}
          error={errors.name?.message}
          inputProps={register("name")}
        />
        <ModalActions
          onCancel={handleClose}
          isSubmitting={busy}
          submitLabel={m.navigation_admin_edit()}
        />
      </form>
    </ModalShellInternal>
  );
};

export function FolderFormModal(props: FolderFormModalProps) {
  if (!props.isOpen) return null;
  return (
    <ClientOnly>
      <FolderFormModalInternal
        key={props.initialData?.id ?? "new"}
        {...props}
      />
    </ClientOnly>
  );
}

// ==================== Bookmark Form Modal ====================

interface BookmarkFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (
    data: CreateBookmarkFormValues,
    savedId?: number,
  ) => Promise<boolean | { id: number }>;
  isSubmitting?: boolean;
  initialData?: NavigationPublicData["bookmarks"][number];
  folders: NavigationPublicData["folders"];
  defaultFolderId?: number | null;
  /** 新建文件夹（返回新文件夹 id，失败返回 null） */
  onCreateFolder: (data: CreateFolderFormValues) => Promise<number | null>;
}

const NEW_FOLDER_VALUE = "__new__";

const BookmarkFormModalInternal = ({
  isOpen,
  onClose,
  onSubmit,
  isSubmitting = false,
  initialData,
  folders,
  defaultFolderId,
  onCreateFolder,
}: BookmarkFormModalProps) => {
  const form = useForm<CreateBookmarkFormValues>({
    resolver: standardSchemaResolver(createBookmarkInputSchema(m)),
    defaultValues: {
      name: initialData?.name ?? "",
      url: initialData?.url ?? "",
      folderId:
        initialData?.folderId ??
        (defaultFolderId !== undefined ? defaultFolderId : null),
      sortOrder: initialData?.sortOrder ?? 0,
    },
  });
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors },
  } = form;

  const [folderSelection, setFolderSelection] = useState<string>(
    String(initialData?.folderId ?? defaultFolderId ?? ""),
  );
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderError, setNewFolderError] = useState<string | undefined>();
  const folderDraftRef = useRef({ folderSelection, newFolderName });
  folderDraftRef.current = { folderSelection, newFolderName };

  const persistedIdRef = useRef(initialData?.id);
  const activeRef = useModalSession();
  const submittingRef = useRef(false);
  const busy = isSubmitting || form.formState.isSubmitting;
  const handleClose = () => {
    if (busy || submittingRef.current) return;
    reset();
    onClose();
  };

  const handleFolderChange = (value: string) => {
    folderDraftRef.current = {
      ...folderDraftRef.current,
      folderSelection: value,
    };
    setFolderSelection(value);
    if (value === NEW_FOLDER_VALUE) {
      setValue("folderId", null);
      setNewFolderError(undefined);
    } else {
      setValue("folderId", value === "" ? null : Number(value));
    }
  };

  const handleConfirm = async (data: CreateBookmarkFormValues) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    const submitted = JSON.stringify(form.getValues());
    const submittedFolder = { ...folderDraftRef.current };
    let expectedDraft = submitted;
    let expectedFolder = submittedFolder;
    try {
      let folderId = data.folderId ?? null;
      if (submittedFolder.folderSelection === NEW_FOLDER_VALUE) {
        const name = submittedFolder.newFolderName.trim();
        if (!name) {
          setNewFolderError(
            m.navigation_validation_required({
              label: m.navigation_field_folder_name(),
            }),
          );
          return;
        }
        const createdId = await onCreateFolder({ name });
        if (!activeRef.current || createdId === null) return;
        folderId = createdId;
        const currentFolder = folderDraftRef.current;
        if (
          currentFolder.folderSelection === submittedFolder.folderSelection &&
          currentFolder.newFolderName === submittedFolder.newFolderName
        ) {
          expectedFolder = {
            folderSelection: String(createdId),
            newFolderName: "",
          };
          folderDraftRef.current = expectedFolder;
          setFolderSelection(expectedFolder.folderSelection);
          setNewFolderName("");
          setValue("folderId", createdId);
          expectedDraft = JSON.stringify({
            ...JSON.parse(submitted),
            folderId: createdId,
          });
        }
      }
      const success = await onSubmit(
        { ...data, folderId },
        persistedIdRef.current,
      );
      if (activeRef.current && typeof success === "object")
        persistedIdRef.current = success.id;
      if (
        activeRef.current &&
        success &&
        JSON.stringify(form.getValues()) === expectedDraft &&
        folderDraftRef.current.folderSelection ===
          expectedFolder.folderSelection &&
        folderDraftRef.current.newFolderName === expectedFolder.newFolderName
      ) {
        reset();
        onClose();
      }
    } finally {
      submittingRef.current = false;
    }
  };

  if (!isOpen) return null;

  return (
    <ModalShellInternal
      isOpen={isOpen}
      onClose={handleClose}
      title={
        initialData
          ? m.navigation_admin_bookmark_modal_edit()
          : m.navigation_admin_bookmark_modal_add()
      }
    >
      <form onSubmit={handleSubmit(handleConfirm)} className="space-y-4">
        <ModalField
          label={m.navigation_field_bookmark_name()}
          error={errors.name?.message}
          inputProps={register("name")}
        />
        <ModalField
          label={m.navigation_field_bookmark_url()}
          error={errors.url?.message}
          inputProps={register("url")}
        />
        <div className="space-y-1.5">
          <label
            className={cn(
              isFuwari
                ? "text-sm font-bold fuwari-text-75"
                : "text-xs font-mono text-muted-foreground uppercase tracking-wider",
            )}
          >
            {m.navigation_field_folder()}
          </label>
          <Select
            value={folderSelection}
            onChange={(e) => handleFolderChange(e.target.value)}
            className={cn(
              "w-full px-3 py-2 text-sm focus:outline-none transition-colors",
              isFuwari
                ? "bg-(--fuwari-input-bg) border border-(--fuwari-input-border) rounded-xl fuwari-text-90 focus:border-(--fuwari-primary)/50"
                : "bg-background border border-border/50 focus:border-foreground/60",
            )}
          >
            <option value="">{m.navigation_all()}</option>
            <option value={NEW_FOLDER_VALUE}>
              {m.navigation_admin_folder_modal_add()}…
            </option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
          </Select>
          {errors.folderId?.message && (
            <p className="text-xs text-red-500">
              {isFuwari
                ? errors.folderId.message
                : `! ${errors.folderId.message}`}
            </p>
          )}
        </div>
        {folderSelection === NEW_FOLDER_VALUE && (
          <ModalField
            label={m.navigation_field_folder_name()}
            placeholder={m.navigation_field_folder_name()}
            error={newFolderError}
            inputProps={{
              value: newFolderName,
              onChange: (e) => {
                setNewFolderName(e.target.value);
                if (newFolderError) setNewFolderError(undefined);
              },
            }}
          />
        )}
        <ModalActions
          onCancel={handleClose}
          isSubmitting={busy}
          submitLabel={m.navigation_admin_edit()}
        />
      </form>
    </ModalShellInternal>
  );
};

export function BookmarkFormModal(props: BookmarkFormModalProps) {
  if (!props.isOpen) return null;
  return (
    <ClientOnly>
      <BookmarkFormModalInternal
        key={props.initialData?.id ?? "new"}
        {...props}
      />
    </ClientOnly>
  );
}
