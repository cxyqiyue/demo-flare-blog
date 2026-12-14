import { standardSchemaResolver } from "@hookform/resolvers/standard-schema";
import { ClientOnly } from "@tanstack/react-router";
import { Loader2, X } from "lucide-react";
import type { ComponentProps } from "react";
import { createPortal } from "react-dom";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { FlareDialog } from "@/components/ui/flare-dialog";
import { Input } from "@/components/ui/input";
import type { CreateFriendLinkInput } from "@/features/friend-links/friend-links.schema";
import { createCreateFriendLinkSchema } from "@/features/friend-links/friend-links.schema";
import { useAdminFriendLinks } from "@/features/friend-links/hooks/use-friend-links";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";
import { FlareFriendLinkFormField } from "./flare-friend-link-form-field";
import { useFriendLinkSaveSession } from "./use-friend-link-save-session";

interface AddFriendLinkModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const AddFriendLinkModalInternal = ({
  isOpen,
  onClose,
}: AddFriendLinkModalProps) => {
  const { createAsync, updateAsync } = useAdminFriendLinks();
  const form = useForm<CreateFriendLinkInput>({
    resolver: standardSchemaResolver(createCreateFriendLinkSchema(m)),
    defaultValues: {
      siteName: "",
      siteUrl: "",
      description: "",
      logoUrl: "",
      contactEmail: "",
    },
  });
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = form;

  const [siteName, siteUrl] = watch(["siteName", "siteUrl"]);

  const handleClose = () => {
    reset();
    onClose();
  };

  const { save: onSubmit, isSaving: isCreating } =
    useFriendLinkSaveSession<CreateFriendLinkInput>({
      getDraft: form.getValues,
      onClose,
      onSave: async (data, savedId) => {
        const draft = {
          siteName: data.siteName,
          siteUrl: data.siteUrl,
          description: data.description ?? "",
          logoUrl: data.logoUrl ?? "",
          contactEmail: data.contactEmail ?? "",
        };
        if (savedId != null) {
          const result = await updateAsync({ data: { id: savedId, ...draft } });
          return result.error || !result.data ? null : { id: result.data.id };
        }
        const created = await createAsync({ data: draft });
        return created ? { id: created.id } : null;
      },
    });

  if (!isOpen) return null;

  if (isFlare) {
    return (
      <FlareDialog
        open={isOpen}
        onClose={handleClose}
        title={m.friend_links_add_modal_title()}
        description={m.friend_links_add_modal_desc()}
      >
        <form
          onSubmit={handleSubmit(onSubmit)}
          aria-busy={isCreating}
          className="min-w-0 space-y-5"
        >
          <FlareFriendLinkFormField
            label={m.friend_links_form_site_name()}
            placeholder={m.friend_links_form_site_name_ph()}
            error={errors.siteName?.message}
            inputProps={register("siteName")}
          />
          <FlareFriendLinkFormField
            label={m.friend_links_form_site_url()}
            placeholder={m.friend_links_form_site_url_ph()}
            error={errors.siteUrl?.message}
            inputProps={register("siteUrl")}
          />
          <FlareFriendLinkFormField
            label={m.friend_links_form_desc()}
            placeholder={m.friend_links_form_desc_ph()}
            error={errors.description?.message}
            inputProps={register("description")}
          />
          <FlareFriendLinkFormField
            label={m.friend_links_form_logo()}
            placeholder={m.friend_links_form_logo_ph()}
            error={errors.logoUrl?.message}
            inputProps={register("logoUrl")}
          />
          <FlareFriendLinkFormField
            label={m.friend_links_form_email()}
            placeholder={m.friend_links_form_email_ph()}
            error={errors.contactEmail?.message}
            inputProps={register("contactEmail")}
          />
          <div className="flex min-w-0 flex-wrap justify-end gap-2 border-t border-border/60 pt-4">
            <Button type="button" variant="outline" onClick={handleClose}>
              {m.friend_links_batch_cancel()}
            </Button>
            <Button
              type="submit"
              disabled={isCreating || !siteName.trim() || !siteUrl.trim()}
            >
              {isCreating ? (
                <Loader2
                  size={16}
                  className="animate-spin"
                  aria-hidden="true"
                />
              ) : null}
              {m.friend_links_add_modal_submit()}
            </Button>
          </div>
        </form>
      </FlareDialog>
    );
  }

  if (isFuwari) {
    return createPortal(
      <div className="fixed inset-0 z-100 flex items-center justify-center p-4 md:p-6 transition-all duration-300">
        <div
          className="absolute inset-0 bg-black/30 backdrop-blur-sm dark:bg-black/50"
          onClick={handleClose}
        />
        <div className="relative w-full max-w-md fuwari-card-base p-5 sm:p-6 flex flex-col max-h-[90vh] overflow-y-auto custom-scrollbar">
          <div className="flex items-start justify-between gap-4 pb-4 border-b border-(--fuwari-input-border)">
            <div className="space-y-1.5">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] fuwari-text-30">
                [ {m.friend_links_admin_tag()} ]
              </p>
              <h3 className="text-xl font-bold fuwari-text-90">
                {m.friend_links_add_modal_title()}
              </h3>
            </div>
            <button
              onClick={handleClose}
              className="shrink-0 p-1 -mr-1 -mt-1 fuwari-text-50 hover:text-(--fuwari-primary) transition-colors"
              aria-label={m.common_close()}
            >
              <X size={20} strokeWidth={1.5} />
            </button>
          </div>

          <p className="text-sm fuwari-text-50 py-4 border-b border-(--fuwari-input-border)">
            {m.friend_links_add_modal_desc()}
          </p>

          <form onSubmit={handleSubmit(onSubmit)} className="py-5 space-y-5">
            <FuwariModalFormField
              label={m.friend_links_form_site_name()}
              placeholder={m.friend_links_form_site_name_ph()}
              error={errors.siteName?.message}
              inputProps={register("siteName")}
            />
            <FuwariModalFormField
              label={m.friend_links_form_site_url()}
              placeholder={m.friend_links_form_site_url_ph()}
              error={errors.siteUrl?.message}
              inputProps={register("siteUrl")}
            />
            <FuwariModalFormField
              label={m.friend_links_form_desc()}
              placeholder={m.friend_links_form_desc_ph()}
              error={errors.description?.message}
              inputProps={register("description")}
            />
            <FuwariModalFormField
              label={m.friend_links_form_logo()}
              placeholder={m.friend_links_form_logo_ph()}
              error={errors.logoUrl?.message}
              inputProps={register("logoUrl")}
            />
            <FuwariModalFormField
              label={m.friend_links_form_email()}
              placeholder={m.friend_links_form_email_ph()}
              error={errors.contactEmail?.message}
              inputProps={register("contactEmail")}
            />
          </form>

          <div className="flex justify-end gap-2.5 pt-5 border-t border-(--fuwari-input-border)">
            <button
              type="button"
              onClick={handleClose}
              className="fuwari-btn-regular rounded-xl h-10 px-4 text-sm font-medium fuwari-text-75 hover:text-(--fuwari-primary) active:scale-95 transition-all"
            >
              {m.friend_links_batch_cancel()}
            </button>
            <Button
              type="submit"
              onClick={handleSubmit(onSubmit)}
              disabled={isCreating || !siteName.trim() || !siteUrl.trim()}
              className="h-10 px-5 text-sm font-bold active:scale-95 transition-all"
            >
              {isCreating ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                m.friend_links_add_modal_submit()
              )}
            </Button>
          </div>
        </div>
      </div>,
      document.body,
    );
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        className="fixed inset-0 bg-background/80 backdrop-blur-sm animate-in fade-in duration-200"
        onClick={handleClose}
      />
      <div className="relative bg-background border border-border/30 p-6 md:p-8 max-w-md w-full mx-4 max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-200 shadow-lg">
        <button
          onClick={handleClose}
          className="absolute right-4 top-4 text-muted-foreground/50 hover:text-foreground transition-colors"
        >
          <X size={16} strokeWidth={1.5} />
        </button>
        <h3 className="text-xl font-serif font-medium mb-6">
          {m.friend_links_add_modal_title()}
        </h3>
        <p className="text-sm text-muted-foreground mb-6">
          {m.friend_links_add_modal_desc()}
        </p>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <ModalFormField
            label={m.friend_links_form_site_name()}
            placeholder={m.friend_links_form_site_name_ph()}
            error={errors.siteName?.message}
            inputProps={register("siteName")}
          />
          <ModalFormField
            label={m.friend_links_form_site_url()}
            placeholder={m.friend_links_form_site_url_ph()}
            error={errors.siteUrl?.message}
            inputProps={register("siteUrl")}
          />
          <ModalFormField
            label={m.friend_links_form_desc()}
            placeholder={m.friend_links_form_desc_ph()}
            error={errors.description?.message}
            inputProps={register("description")}
          />
          <ModalFormField
            label={m.friend_links_form_logo()}
            placeholder={m.friend_links_form_logo_ph()}
            error={errors.logoUrl?.message}
            inputProps={register("logoUrl")}
          />
          <ModalFormField
            label={m.friend_links_form_email()}
            placeholder={m.friend_links_form_email_ph()}
            error={errors.contactEmail?.message}
            inputProps={register("contactEmail")}
          />
          <div className="flex justify-end gap-3 pt-4">
            <Button
              type="button"
              variant="ghost"
              onClick={handleClose}
              className="font-mono text-xs uppercase tracking-widest rounded-none"
            >
              {m.friend_links_batch_cancel()}
            </Button>
            <Button
              type="submit"
              disabled={isCreating || !siteName.trim() || !siteUrl.trim()}
              className="rounded-none bg-foreground text-background hover:bg-foreground/90 font-mono text-xs uppercase tracking-widest"
            >
              {isCreating ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                m.friend_links_add_modal_submit()
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
};

export function AddFriendLinkModal(props: AddFriendLinkModalProps) {
  if (!props.isOpen) return null;
  return (
    <ClientOnly>
      <AddFriendLinkModalInternal {...props} />
    </ClientOnly>
  );
}

const FuwariModalFormField = ({
  label,
  placeholder,
  error,
  inputProps,
}: {
  label: string;
  placeholder?: string;
  error?: string;
  inputProps: ComponentProps<typeof Input>;
}) => {
  return (
    <div className="space-y-2">
      <label className="block text-sm font-bold fuwari-text-75">{label}</label>
      <Input {...inputProps} placeholder={placeholder} />
      {error && <p className="text-xs text-red-500 font-medium">! {error}</p>}
    </div>
  );
};

function ModalFormField({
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
  return (
    <div className="space-y-1.5">
      <label className="text-xs font-mono text-muted-foreground uppercase tracking-wider">
        {label}
      </label>
      <Input
        {...inputProps}
        placeholder={placeholder}
        className="bg-transparent border-0 border-b border-border/50 text-base px-0 rounded-none focus-visible:ring-0 focus-visible:border-foreground transition-all shadow-none h-auto py-1.5 placeholder:text-muted-foreground/30"
      />
      {error && <p className="text-xs text-red-500">! {error}</p>}
    </div>
  );
}
