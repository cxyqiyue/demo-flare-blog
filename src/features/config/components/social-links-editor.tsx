import { Plus, Trash2 } from "lucide-react";
import { useFieldArray, useFormContext } from "react-hook-form";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { AssetUploadField } from "@/features/config/components/asset-upload-field";
import type { SystemConfig } from "@/features/config/config.schema";
import {
  SOCIAL_PLATFORM_KEYS,
  SOCIAL_PLATFORMS,
} from "@/features/config/utils/social-platforms";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";

export function SocialLinksEditor() {
  const { register, control, watch } = useFormContext<SystemConfig>();
  const { fields, append, remove } = useFieldArray({
    control,
    name: "site.social",
  });

  if (isFuwari) {
    return (
      <div className="flex flex-col gap-3">
        {fields.map((field, index) => {
          const platform = watch(`site.social.${index}.platform`);
          return (
            <div
              key={field.id}
              className="fuwari-card-base p-4 space-y-3 bg-(--fuwari-btn-regular-bg)"
            >
              <div
                className={
                  isFlare
                    ? "flex flex-wrap items-start gap-3"
                    : "flex items-start gap-2 sm:gap-3"
                }
              >
                <Select
                  {...register(`site.social.${index}.platform`)}
                  aria-label={`${m.settings_site_section_social_title()} ${index + 1}`}
                  className="shrink-0 h-9 min-w-25 sm:min-w-30 rounded-xl border border-(--fuwari-input-border) bg-(--fuwari-card-bg) px-3 text-sm fuwari-text-90 focus:outline-none focus:border-(--fuwari-primary)/50"
                >
                  {SOCIAL_PLATFORM_KEYS.map((key) => (
                    <option key={key} value={key}>
                      {key === "custom"
                        ? m.settings_social_custom()
                        : SOCIAL_PLATFORMS[key].label}
                    </option>
                  ))}
                </Select>

                <div className="flex-1 min-w-0">
                  <Input
                    {...register(`site.social.${index}.url`)}
                    placeholder={m.settings_social_url_ph()}
                  />
                </div>

                <button
                  type="button"
                  onClick={() => remove(index)}
                  className="shrink-0 h-9 w-9 flex items-center justify-center rounded-lg fuwari-btn-regular text-muted-foreground hover:text-destructive active:scale-90 transition-all"
                >
                  <Trash2 size={16} />
                </button>
              </div>

              {platform === "custom" && (
                <div className="flex flex-col sm:flex-row items-start gap-3 sm:gap-4 pt-3">
                  <div className="w-full sm:w-56 shrink-0 space-y-2">
                    <Input
                      {...register(`site.social.${index}.label`)}
                      placeholder={m.settings_social_label_ph()}
                    />
                  </div>
                  <div className="w-full sm:flex-1 shrink-0 min-w-0">
                    <AssetUploadField
                      name={`site.social.${index}.icon`}
                      assetPath={`social/custom-${field.id}`}
                      identity={field.id}
                      accept=".svg,.png,.webp"
                      label={m.settings_social_icon()}
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => append({ platform: "github", url: "" })}
          className="flex items-center justify-center gap-2 self-start h-10 px-4 rounded-xl fuwari-btn-regular text-sm font-medium fuwari-text-75 hover:text-(--fuwari-primary) active:scale-95 transition-all"
        >
          <Plus size={16} />
          {m.settings_social_add()}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {fields.map((field, index) => {
        const platform = watch(`site.social.${index}.platform`);
        return (
          <div
            key={field.id}
            className="flex flex-col gap-3 p-4 border border-border/30 rounded-lg bg-background/30"
          >
            <div
              className={
                isFlare
                  ? "flex flex-wrap items-start gap-3"
                  : "flex items-start gap-2 sm:gap-3"
              }
            >
              <Select
                {...register(`site.social.${index}.platform`)}
                aria-label={`${m.settings_site_section_social_title()} ${index + 1}`}
                className={
                  isFlare
                    ? "min-h-11 max-w-full shrink-0 rounded-xl border border-border bg-card px-3 text-base sm:text-sm"
                    : "h-9 rounded-md border border-input bg-background px-3 text-sm shrink-0 min-w-25 sm:min-w-30"
                }
              >
                {SOCIAL_PLATFORM_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {key === "custom"
                      ? m.settings_social_custom()
                      : SOCIAL_PLATFORMS[key].label}
                  </option>
                ))}
              </Select>

              <div className="flex-1 min-w-0">
                <Input
                  {...register(`site.social.${index}.url`)}
                  placeholder={m.settings_social_url_ph()}
                />
              </div>

              <button
                type="button"
                onClick={() => remove(index)}
                aria-label="移除社交链接"
                className={
                  isFlare
                    ? "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    : "h-9 w-9 flex items-center justify-center shrink-0 text-muted-foreground hover:text-destructive transition-colors rounded-md hover:bg-muted/50"
                }
              >
                <Trash2 size={16} />
              </button>
            </div>

            {platform === "custom" && (
              <div className="flex flex-col sm:flex-row items-start gap-3 sm:gap-4 pt-2 sm:pt-0 border-t sm:border-t-0 border-border/10">
                <div className="w-full sm:w-48 shrink-0">
                  {/* Invisible spacer to match AssetUploadField's label height on desktop */}
                  <div
                    className="hidden sm:flex space-y-1 min-h-10 flex-col justify-end"
                    aria-hidden="true"
                  >
                    <p className="text-sm font-medium opacity-0 select-none">
                      Spacer
                    </p>
                    <div className="h-4" />
                  </div>
                  <Input
                    {...register(`site.social.${index}.label`)}
                    placeholder={m.settings_social_label_ph()}
                  />
                </div>
                <div className="w-full sm:flex-1 shrink-0 min-w-0">
                  <AssetUploadField
                    name={`site.social.${index}.icon`}
                    assetPath={`social/custom-${field.id}`}
                    identity={field.id}
                    accept=".svg,.png,.webp"
                    label={m.settings_social_icon()}
                  />
                </div>
              </div>
            )}
          </div>
        );
      })}

      <button
        type="button"
        onClick={() => append({ platform: "github", url: "" })}
        className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        <Plus size={16} />
        {m.settings_social_add()}
      </button>
    </div>
  );
}
