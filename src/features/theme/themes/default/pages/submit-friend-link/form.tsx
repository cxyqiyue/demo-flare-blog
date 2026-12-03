import { Loader2 } from "lucide-react";
import { useId } from "react";
import { Input } from "@/components/ui/input";
import type { FriendLinkSubmitFormData } from "@/features/theme/contract/pages";
import { m } from "@/paraglide/messages";

interface FriendLinkSubmitFormProps {
  form: FriendLinkSubmitFormData;
}

export function FriendLinkSubmitForm({ form }: FriendLinkSubmitFormProps) {
  const { register, errors, handleSubmit, isSubmitting } = form;
  const id = useId();
  const inputClassName =
    "bg-transparent border-0 border-b border-border text-foreground font-serif text-lg px-0 rounded-none focus-visible:ring-0 focus-visible:border-foreground transition-all placeholder:text-muted-foreground/30 shadow-none h-auto py-2";
  const monoInputClassName =
    "bg-transparent border-0 border-b border-border text-foreground font-mono text-sm px-0 rounded-none focus-visible:ring-0 focus-visible:border-foreground transition-all placeholder:text-muted-foreground/30 shadow-none h-auto py-2";
  const fields = [
    {
      name: "siteName",
      label: m.friend_link_field_site_name(),
      placeholder: m.friend_link_placeholder_site_name_default(),
      required: true,
      className: inputClassName,
    },
    {
      name: "siteUrl",
      label: m.friend_link_field_site_url(),
      placeholder: m.friend_link_placeholder_site_url(),
      required: true,
      className: monoInputClassName,
    },
    {
      name: "description",
      label: m.friend_link_field_description_default(),
      placeholder: m.friend_link_placeholder_description_default(),
      required: false,
      className: inputClassName,
    },
    {
      name: "logoUrl",
      label: m.friend_link_field_logo_url_default(),
      placeholder: m.friend_link_placeholder_site_url(),
      required: false,
      className: monoInputClassName,
    },
    {
      name: "contactEmail",
      label: m.friend_link_field_contact_email(),
      placeholder: m.friend_link_placeholder_contact_email_default(),
      required: true,
      className: monoInputClassName,
    },
  ] as const;

  return (
    <form onSubmit={handleSubmit} className="space-y-8">
      <div className="space-y-6">
        {fields.map((field) => {
          const inputId = `${id}-${field.name}`;
          const error = errors[field.name];
          return (
            <div key={field.name} className="space-y-2 group">
              <label
                htmlFor={inputId}
                className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider group-focus-within:text-foreground transition-colors"
              >
                {field.label}
                {field.required ? " *" : ""}
              </label>
              <Input
                id={inputId}
                {...register(field.name)}
                className={field.className}
                placeholder={field.placeholder}
                aria-required={field.required}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? `${inputId}-error` : undefined}
              />
              {error && (
                <span
                  id={`${inputId}-error`}
                  className="text-[10px] text-destructive font-mono"
                >
                  {error.message}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex justify-start">
        <button
          type="submit"
          disabled={isSubmitting}
          className="font-mono text-xs text-muted-foreground hover:text-foreground hover:bg-transparent p-0 h-auto transition-colors disabled:opacity-50"
        >
          {isSubmitting ? (
            <span className="flex items-center gap-2">
              <Loader2 size={12} className="animate-spin" />{" "}
              {m.friend_link_submitting()}
            </span>
          ) : (
            m.friend_link_submit_button_default()
          )}
        </button>
      </div>
    </form>
  );
}
