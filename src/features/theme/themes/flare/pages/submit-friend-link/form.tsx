import { Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import type { FriendLinkSubmitFormData } from "@/features/theme/contract/pages";
import { m } from "@/paraglide/messages";

interface FriendLinkSubmitFormProps {
  form: FriendLinkSubmitFormData;
}

export function FriendLinkSubmitForm({ form }: FriendLinkSubmitFormProps) {
  const { register, errors, handleSubmit, isSubmitting } = form;

  const inputClassName =
    "h-11 rounded-lg border border-border/60 bg-background/60 px-3 text-base md:text-sm shadow-none focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:border-border";

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-2 md:col-span-1">
          <label
            htmlFor="friend-link-site-name"
            className="text-sm font-medium text-foreground/90"
          >
            {m.friend_link_field_site_name()} *
          </label>
          <Input
            id="friend-link-site-name"
            {...register("siteName")}
            aria-invalid={Boolean(errors.siteName)}
            aria-describedby={
              errors.siteName ? "friend-link-site-name-error" : undefined
            }
            className={inputClassName}
            placeholder={m.friend_link_placeholder_site_name_default()}
          />
          {errors.siteName && (
            <span
              id={"friend-link-site-name-error"}
              role="alert"
              className="text-xs text-destructive"
            >
              {errors.siteName.message}
            </span>
          )}
        </div>

        <div className="space-y-2 md:col-span-1">
          <label
            htmlFor="friend-link-site-url"
            className="text-sm font-medium text-foreground/90"
          >
            {m.friend_link_field_site_url()} *
          </label>
          <Input
            id="friend-link-site-url"
            {...register("siteUrl")}
            aria-invalid={Boolean(errors.siteUrl)}
            aria-describedby={
              errors.siteUrl ? "friend-link-site-url-error" : undefined
            }
            className={inputClassName}
            placeholder={m.friend_link_placeholder_site_url()}
          />
          {errors.siteUrl && (
            <span
              id={"friend-link-site-url-error"}
              role="alert"
              className="text-xs text-destructive"
            >
              {errors.siteUrl.message}
            </span>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <label
          htmlFor="friend-link-description"
          className="text-sm font-medium text-foreground/90"
        >
          {m.friend_link_field_description_default()}
        </label>
        <Input
          id="friend-link-description"
          {...register("description")}
          aria-invalid={Boolean(errors.description)}
          aria-describedby={
            errors.description ? "friend-link-description-error" : undefined
          }
          className={inputClassName}
          placeholder={m.friend_link_placeholder_description_default()}
        />
        {errors.description && (
          <span
            id={"friend-link-description-error"}
            role="alert"
            className="text-xs text-destructive"
          >
            {errors.description.message}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-2">
          <label
            htmlFor="friend-link-logo-url"
            className="text-sm font-medium text-foreground/90"
          >
            {m.friend_link_field_logo_url_default()}
          </label>
          <Input
            id="friend-link-logo-url"
            {...register("logoUrl")}
            aria-invalid={Boolean(errors.logoUrl)}
            aria-describedby={
              errors.logoUrl ? "friend-link-logo-url-error" : undefined
            }
            className={inputClassName}
            placeholder={m.friend_link_placeholder_site_url()}
          />
          {errors.logoUrl && (
            <span
              id={"friend-link-logo-url-error"}
              role="alert"
              className="text-xs text-destructive"
            >
              {errors.logoUrl.message}
            </span>
          )}
        </div>

        <div className="space-y-2">
          <label
            htmlFor="friend-link-contact-email"
            className="text-sm font-medium text-foreground/90"
          >
            {m.friend_link_field_contact_email()} *
          </label>
          <Input
            id="friend-link-contact-email"
            {...register("contactEmail")}
            aria-invalid={Boolean(errors.contactEmail)}
            aria-describedby={
              errors.contactEmail
                ? "friend-link-contact-email-error"
                : undefined
            }
            className={inputClassName}
            placeholder={m.friend_link_placeholder_contact_email_default()}
          />
          {errors.contactEmail && (
            <span
              id={"friend-link-contact-email-error"}
              role="alert"
              className="text-xs text-destructive"
            >
              {errors.contactEmail.message}
            </span>
          )}
        </div>
      </div>

      <div className="pt-1">
        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex items-center justify-center gap-2 rounded-full bg-foreground text-background px-5 py-2.5 text-sm font-medium hover:opacity-90 transition disabled:opacity-50"
        >
          {isSubmitting ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              {m.friend_link_submitting()}
            </>
          ) : (
            m.friend_link_submit_button_default()
          )}
        </button>
      </div>
    </form>
  );
}
