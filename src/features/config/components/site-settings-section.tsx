import { useId } from "react";
import { useFormContext } from "react-hook-form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AssetUploadField } from "@/features/config/components/asset-upload-field";
import { Field } from "@/features/config/components/site-settings-fields";
import { SocialLinksEditor } from "@/features/config/components/social-links-editor";
import { DefaultThemeSettings } from "@/features/config/components/themes/default-theme-settings";
import { FlareThemeSettings } from "@/features/config/components/themes/flare-theme-settings";
import { FuwariThemeSettings } from "@/features/config/components/themes/fuwari-theme-settings";
import type { SystemConfig } from "@/features/config/config.schema";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";

function ThemeSettingsContent() {
  switch (__THEME_NAME__) {
    case "default":
      return <DefaultThemeSettings />;
    case "fuwari":
      return <FuwariThemeSettings />;
    case "flare":
      return <FlareThemeSettings />;
    default: {
      __THEME_NAME__ satisfies never;
      return null;
    }
  }
}

function SectionShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={
        isFlare
          ? "min-w-0 overflow-hidden rounded-xl border border-border/60 bg-card"
          : "border border-border/30 bg-background/50 overflow-hidden"
      }
    >
      <div
        className={
          isFlare
            ? "space-y-2 border-b border-border/50 p-4 sm:p-5"
            : "p-8 space-y-2 border-b border-border/20"
        }
      >
        <h3 className="text-lg font-medium text-foreground">{title}</h3>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <div
        className={
          isFlare
            ? "grid min-w-0 gap-5 p-4 sm:p-5 min-[1200px]:grid-cols-2"
            : "p-8 grid gap-8 md:grid-cols-2"
        }
      >
        {children}
      </div>
    </section>
  );
}

export function SiteSettingsSection() {
  const {
    register,
    formState: { errors },
  } = useFormContext<SystemConfig>();
  const basicFieldsId = useId();
  const basicControlId = (name: "title" | "author" | "description") =>
    isFlare ? `${basicFieldsId}-${name}` : undefined;
  const basicControlProps = (
    name: "title" | "author" | "description",
    error?: string,
    hint?: string,
  ) => {
    const id = basicControlId(name);
    if (!id) return {};
    return {
      id,
      "aria-invalid": error ? true : undefined,
      "aria-describedby":
        [hint ? `${id}-hint` : undefined, error ? `${id}-error` : undefined]
          .filter(Boolean)
          .join(" ") || undefined,
    };
  };

  const getInputClassName = (error?: string) =>
    error ? "border-destructive focus-visible:border-destructive" : undefined;

  if (isFuwari) {
    return <FuwariSiteSettingsSection />;
  }

  return (
    <div className="space-y-12 animate-in fade-in slide-in-from-bottom-2 duration-700">
      <SectionShell
        title={m.settings_site_section_basic_title()}
        description={m.settings_site_section_basic_desc()}
      >
        <Field
          label={m.settings_site_field_title()}
          hint={m.settings_site_field_title_hint()}
          error={errors.site?.title?.message}
          controlId={basicControlId("title")}
        >
          <Input
            {...register("site.title")}
            {...basicControlProps(
              "title",
              errors.site?.title?.message,
              m.settings_site_field_title_hint(),
            )}
            className={getInputClassName(errors.site?.title?.message)}
            placeholder={m.settings_site_field_title_ph()}
          />
        </Field>
        <Field
          label={m.settings_site_field_author()}
          error={errors.site?.author?.message}
          controlId={basicControlId("author")}
        >
          <Input
            {...register("site.author")}
            {...basicControlProps("author", errors.site?.author?.message)}
            className={getInputClassName(errors.site?.author?.message)}
            placeholder={m.settings_site_field_author_ph()}
          />
        </Field>
        <Field
          label={m.settings_site_field_description()}
          hint={m.settings_site_field_description_hint()}
          error={errors.site?.description?.message}
          controlId={basicControlId("description")}
        >
          <Textarea
            {...register("site.description")}
            {...basicControlProps(
              "description",
              errors.site?.description?.message,
              m.settings_site_field_description_hint(),
            )}
            className={getInputClassName(errors.site?.description?.message)}
            placeholder={m.settings_site_field_description_ph()}
          />
        </Field>
      </SectionShell>

      <SectionShell
        title={m.settings_site_section_social_title()}
        description={m.settings_site_section_social_desc()}
      >
        <div className={isFlare ? "min-[1200px]:col-span-2" : "md:col-span-2"}>
          <SocialLinksEditor />
        </div>
      </SectionShell>

      <SectionShell
        title={m.settings_site_section_icons_title()}
        description={m.settings_site_section_icons_desc()}
      >
        <AssetUploadField
          name="site.icons.faviconSvg"
          assetPath="favicon/favicon.svg"
          accept=".svg"
          readOnly
          label={m.settings_site_field_favicon_svg()}
          error={errors.site?.icons?.faviconSvg?.message}
        />
        <AssetUploadField
          name="site.icons.faviconIco"
          assetPath="favicon/favicon.ico"
          accept=".ico"
          readOnly
          label={m.settings_site_field_favicon_ico()}
          error={errors.site?.icons?.faviconIco?.message}
        />
        <AssetUploadField
          name="site.icons.favicon96"
          assetPath="favicon/favicon-96x96.png"
          accept=".png"
          readOnly
          label={m.settings_site_field_favicon_96()}
          error={errors.site?.icons?.favicon96?.message}
        />
        <AssetUploadField
          name="site.icons.appleTouchIcon"
          assetPath="favicon/apple-touch-icon.png"
          accept=".png"
          readOnly
          label={m.settings_site_field_apple_touch_icon()}
          error={errors.site?.icons?.appleTouchIcon?.message}
        />
        <AssetUploadField
          name="site.icons.webApp192"
          assetPath="favicon/web-app-manifest-192x192.png"
          accept=".png,.webp"
          readOnly
          label={m.settings_site_field_web_app_192()}
          error={errors.site?.icons?.webApp192?.message}
        />
        <AssetUploadField
          name="site.icons.webApp512"
          assetPath="favicon/web-app-manifest-512x512.png"
          accept=".png,.webp"
          readOnly
          label={m.settings_site_field_web_app_512()}
          error={errors.site?.icons?.webApp512?.message}
        />
      </SectionShell>

      <SectionShell
        title={m.settings_site_section_theme_title()}
        description={m.settings_site_section_theme_desc({
          theme: __THEME_NAME__,
        })}
      >
        {isFlare ? (
          <div className="min-w-0 min-[1200px]:col-span-2">
            <ThemeSettingsContent />
          </div>
        ) : (
          <ThemeSettingsContent />
        )}
      </SectionShell>
    </div>
  );
}

function FuwariSiteSettingsSection() {
  const {
    register,
    formState: { errors },
  } = useFormContext<SystemConfig>();

  const getInputClassName = (error?: string) =>
    error ? "border-destructive focus-visible:border-destructive" : undefined;

  return (
    <div className="flex flex-col gap-4">
      {/* Basic info */}
      <div className="fuwari-card-base p-4 sm:p-5 md:p-6 fuwari-onload-animation">
        <div className="mb-5">
          <h3 className="text-lg font-bold fuwari-text-90">
            {m.settings_site_section_basic_title()}
          </h3>
          <p className="text-sm fuwari-text-50">
            {m.settings_site_section_basic_desc()}
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Field
            label={m.settings_site_field_title()}
            hint={m.settings_site_field_title_hint()}
            error={errors.site?.title?.message}
          >
            <Input
              {...register("site.title")}
              className={getInputClassName(errors.site?.title?.message)}
              placeholder={m.settings_site_field_title_ph()}
            />
          </Field>
          <Field
            label={m.settings_site_field_author()}
            error={errors.site?.author?.message}
          >
            <Input
              {...register("site.author")}
              className={getInputClassName(errors.site?.author?.message)}
              placeholder={m.settings_site_field_author_ph()}
            />
          </Field>
          <div className="md:col-span-2">
            <Field
              label={m.settings_site_field_description()}
              hint={m.settings_site_field_description_hint()}
              error={errors.site?.description?.message}
            >
              <Textarea
                {...register("site.description")}
                className={getInputClassName(errors.site?.description?.message)}
                placeholder={m.settings_site_field_description_ph()}
              />
            </Field>
          </div>
        </div>
      </div>

      {/* Social links */}
      <div className="fuwari-card-base p-4 sm:p-5 md:p-6 fuwari-onload-animation">
        <div className="mb-5">
          <h3 className="text-lg font-bold fuwari-text-90">
            {m.settings_site_section_social_title()}
          </h3>
          <p className="text-sm fuwari-text-50">
            {m.settings_site_section_social_desc()}
          </p>
        </div>
        <SocialLinksEditor />
      </div>

      {/* Icons */}
      <div className="fuwari-card-base p-4 sm:p-5 md:p-6 fuwari-onload-animation">
        <div className="mb-5">
          <h3 className="text-lg font-bold fuwari-text-90">
            {m.settings_site_section_icons_title()}
          </h3>
          <p className="text-sm fuwari-text-50">
            {m.settings_site_section_icons_desc()}
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <AssetUploadField
            name="site.icons.faviconSvg"
            assetPath="favicon/favicon.svg"
            accept=".svg"
            readOnly
            label={m.settings_site_field_favicon_svg()}
            error={errors.site?.icons?.faviconSvg?.message}
          />
          <AssetUploadField
            name="site.icons.faviconIco"
            assetPath="favicon/favicon.ico"
            accept=".ico"
            readOnly
            label={m.settings_site_field_favicon_ico()}
            error={errors.site?.icons?.faviconIco?.message}
          />
          <AssetUploadField
            name="site.icons.favicon96"
            assetPath="favicon/favicon-96x96.png"
            accept=".png"
            readOnly
            label={m.settings_site_field_favicon_96()}
            error={errors.site?.icons?.favicon96?.message}
          />
          <AssetUploadField
            name="site.icons.appleTouchIcon"
            assetPath="favicon/apple-touch-icon.png"
            accept=".png"
            readOnly
            label={m.settings_site_field_apple_touch_icon()}
            error={errors.site?.icons?.appleTouchIcon?.message}
          />
          <AssetUploadField
            name="site.icons.webApp192"
            assetPath="favicon/web-app-manifest-192x192.png"
            accept=".png,.webp"
            readOnly
            label={m.settings_site_field_web_app_192()}
            error={errors.site?.icons?.webApp192?.message}
          />
          <AssetUploadField
            name="site.icons.webApp512"
            assetPath="favicon/web-app-manifest-512x512.png"
            accept=".png,.webp"
            readOnly
            label={m.settings_site_field_web_app_512()}
            error={errors.site?.icons?.webApp512?.message}
          />
        </div>
      </div>

      {/* Theme */}
      <div className="fuwari-card-base p-4 sm:p-5 md:p-6 fuwari-onload-animation">
        <div className="mb-5">
          <h3 className="text-lg font-bold fuwari-text-90">
            {m.settings_site_section_theme_title()}
          </h3>
          <p className="text-sm fuwari-text-50">
            {m.settings_site_section_theme_desc({
              theme: __THEME_NAME__,
            })}
          </p>
        </div>
        <ThemeSettingsContent />
      </div>
    </div>
  );
}
