import { Eye, EyeOff, Globe, Lock } from "lucide-react";
import { useId } from "react";
import type { FieldPath, FieldValues, UseFormRegister } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SecretInput } from "@/features/config/components/secret-input";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";

interface EmailCredentialsPanelProps<TFieldValues extends FieldValues> {
  register: UseFormRegister<TFieldValues>;
  showPassword: boolean;
  hostError?: string;
  portError?: string;
  usernameError?: string;
  passwordError?: string;
  senderNameError?: string;
  senderAddressError?: string;
  onTogglePasswordVisibility: () => void;
  onFieldChange: () => void;
}

export function EmailCredentialsPanel<TFieldValues extends FieldValues>({
  register,
  showPassword,
  hostError,
  portError,
  usernameError,
  passwordError,
  senderNameError,
  senderAddressError,
  onTogglePasswordVisibility,
  onFieldChange,
}: EmailCredentialsPanelProps<TFieldValues>) {
  const id = useId();
  const flareFieldId = (field: string) => `${id}-email-${field}`;
  const flareInputProps = (field: string, error?: string) =>
    isFlare
      ? {
          id: flareFieldId(field),
          "aria-invalid": Boolean(error),
          "aria-describedby": error
            ? `${flareFieldId(field)}-error`
            : undefined,
        }
      : {};
  const flareErrorProps = (field: string) =>
    isFlare
      ? { id: `${flareFieldId(field)}-error`, role: "alert" as const }
      : {};

  if (isFuwari) {
    return (
      <div className="fuwari-card-base p-4 sm:p-5 md:p-6 fuwari-onload-animation">
        <div className="flex items-center gap-3 mb-5">
          <div className="rounded-xl bg-(--fuwari-btn-regular-bg) p-2 shrink-0">
            <Lock size={16} className="fuwari-text-50" />
          </div>
          <h5 className="text-sm font-bold fuwari-text-75">
            {m.settings_email_creds_server_title()}
          </h5>
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <label className="block space-y-2">
            <span className="block text-sm font-bold fuwari-text-75">
              {m.settings_email_creds_host_label()}
            </span>
            <Input
              id="email-host"
              {...register("email.host" as FieldPath<TFieldValues>, {
                onChange: onFieldChange,
              })}
              placeholder={m.settings_email_creds_host_ph()}
            />
            {hostError && (
              <span className="text-xs text-destructive">{hostError}</span>
            )}
          </label>

          <label className="block space-y-2">
            <span className="block text-sm font-bold fuwari-text-75">
              {m.settings_email_creds_port_label()}
            </span>
            <Input
              id="email-port"
              type="number"
              {...register("email.port" as FieldPath<TFieldValues>, {
                onChange: onFieldChange,
                valueAsNumber: true,
              })}
              placeholder={m.settings_email_creds_port_ph()}
            />
            {portError && (
              <span className="text-xs text-destructive">{portError}</span>
            )}
          </label>

          <label className="block space-y-2">
            <span className="block text-sm font-bold fuwari-text-75">
              {m.settings_email_creds_username_label()}
            </span>
            <Input
              id="email-username"
              {...register("email.username" as FieldPath<TFieldValues>, {
                onChange: onFieldChange,
              })}
              placeholder={m.settings_email_creds_username_ph()}
            />
            {usernameError && (
              <span className="text-xs text-destructive">{usernameError}</span>
            )}
          </label>

          <label className="block space-y-2">
            <span className="block text-sm font-bold fuwari-text-75">
              {m.settings_email_creds_password_label()}
            </span>
            <div className="relative">
              <SecretInput
                id="email-password"
                type={showPassword ? "text" : "password"}
                {...register("email.password" as FieldPath<TFieldValues>, {
                  onChange: onFieldChange,
                })}
                placeholder={m.settings_email_creds_password_ph()}
                className="pr-12"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onTogglePasswordVisibility}
                className="absolute right-2 top-1/2 h-8 w-8 -translate-y-1/2 rounded-lg text-muted-foreground/30 transition-colors hover:text-foreground"
              >
                {showPassword ? (
                  <EyeOff size={16} strokeWidth={1.5} />
                ) : (
                  <Eye size={16} strokeWidth={1.5} />
                )}
              </Button>
            </div>
            {passwordError && (
              <span className="text-xs text-destructive">{passwordError}</span>
            )}
          </label>
        </div>

        <div className="mt-6 flex items-center gap-3 border-t border-(--fuwari-input-border) pt-6">
          <div className="rounded-xl bg-(--fuwari-btn-regular-bg) p-2 shrink-0">
            <Globe size={16} className="fuwari-text-50" />
          </div>
          <h5 className="text-sm font-bold fuwari-text-75">
            {m.settings_email_creds_info_title()}
          </h5>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
          <label className="block space-y-2">
            <span className="block text-sm font-bold fuwari-text-75">
              {m.settings_email_creds_sender_name_label()}
            </span>
            <Input
              {...register("email.senderName" as FieldPath<TFieldValues>, {
                onChange: onFieldChange,
              })}
              placeholder={m.settings_email_creds_sender_name_ph()}
            />
            {senderNameError && (
              <span className="text-xs text-destructive">
                {senderNameError}
              </span>
            )}
          </label>

          <label className="block space-y-2">
            <span className="block text-sm font-bold fuwari-text-75">
              {m.settings_email_creds_sender_addr_label()}
            </span>
            <Input
              type="email"
              {...register("email.senderAddress" as FieldPath<TFieldValues>, {
                onChange: onFieldChange,
              })}
              placeholder={m.settings_email_creds_sender_addr_ph()}
            />
            {senderAddressError && (
              <span className="text-xs text-destructive">
                {senderAddressError}
              </span>
            )}
          </label>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className={isFlare ? "space-y-5 p-4 sm:p-5" : "space-y-8 p-8"}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="rounded-sm bg-muted/40 p-2">
              <Lock size={16} className="text-muted-foreground" />
            </div>
            <h5 className="text-sm font-medium text-foreground">
              {m.settings_email_creds_server_title()}
            </h5>
          </div>
        </div>

        <div
          className={
            isFlare
              ? "grid min-w-0 grid-cols-1 gap-x-6 gap-y-5 px-0 lg:grid-cols-2"
              : "grid grid-cols-1 gap-x-16 gap-y-10 px-2 xl:grid-cols-2"
          }
        >
          <div className="space-y-4">
            <label
              htmlFor={isFlare ? flareFieldId("host") : "email-host"}
              className="text-sm text-muted-foreground"
            >
              {m.settings_email_creds_host_label()}
            </label>
            <Input
              id="email-host"
              {...flareInputProps("host", hostError)}
              {...register("email.host" as FieldPath<TFieldValues>, {
                onChange: onFieldChange,
              })}
              placeholder={m.settings_email_creds_host_ph()}
              className={
                isFlare
                  ? "h-10 w-full rounded-md border-border/60 bg-background px-3 py-2 text-sm text-foreground focus-visible:ring-2"
                  : "w-full rounded-none border border-border/30 bg-muted/10 px-4 py-6 text-sm text-foreground transition-all focus-visible:border-border/60 focus-visible:ring-1 focus-visible:ring-foreground/10"
              }
            />
            {hostError && (
              <p {...flareErrorProps("host")} className="text-xs text-red-500">
                ! {hostError}
              </p>
            )}
          </div>

          <div className="space-y-4">
            <label
              htmlFor={isFlare ? flareFieldId("port") : "email-port"}
              className="text-sm text-muted-foreground"
            >
              {m.settings_email_creds_port_label()}
            </label>
            <Input
              id="email-port"
              {...flareInputProps("port", portError)}
              type="number"
              {...register("email.port" as FieldPath<TFieldValues>, {
                onChange: onFieldChange,
                valueAsNumber: true,
              })}
              placeholder={m.settings_email_creds_port_ph()}
              className={
                isFlare
                  ? "h-10 w-full rounded-md border-border/60 bg-background px-3 py-2 text-sm text-foreground focus-visible:ring-2"
                  : "w-full rounded-none border border-border/30 bg-muted/10 px-4 py-6 text-sm text-foreground transition-all focus-visible:border-border/60 focus-visible:ring-1 focus-visible:ring-foreground/10"
              }
            />
            {portError && (
              <p {...flareErrorProps("port")} className="text-xs text-red-500">
                ! {portError}
              </p>
            )}
          </div>

          <div className="space-y-4">
            <label
              htmlFor={isFlare ? flareFieldId("username") : "email-username"}
              className="text-sm text-muted-foreground"
            >
              {m.settings_email_creds_username_label()}
            </label>
            <Input
              id="email-username"
              {...flareInputProps("username", usernameError)}
              {...register("email.username" as FieldPath<TFieldValues>, {
                onChange: onFieldChange,
              })}
              placeholder={m.settings_email_creds_username_ph()}
              className={
                isFlare
                  ? "h-10 w-full rounded-md border-border/60 bg-background px-3 py-2 text-sm text-foreground focus-visible:ring-2"
                  : "w-full rounded-none border border-border/30 bg-muted/10 px-4 py-6 text-sm text-foreground transition-all focus-visible:border-border/60 focus-visible:ring-1 focus-visible:ring-foreground/10"
              }
            />
            {usernameError && (
              <p
                {...flareErrorProps("username")}
                className="text-xs text-red-500"
              >
                ! {usernameError}
              </p>
            )}
          </div>

          <div className="space-y-4">
            <label
              htmlFor={isFlare ? flareFieldId("password") : "email-password"}
              className="text-sm text-muted-foreground"
            >
              {m.settings_email_creds_password_label()}
            </label>
            <div className="relative group/input">
              <SecretInput
                id="email-password"
                {...flareInputProps("password", passwordError)}
                type={showPassword ? "text" : "password"}
                {...register("email.password" as FieldPath<TFieldValues>, {
                  onChange: onFieldChange,
                })}
                placeholder={m.settings_email_creds_password_ph()}
                className={
                  isFlare
                    ? "h-10 w-full rounded-md border-border/60 bg-background px-3 py-2 pr-12 text-sm text-foreground focus-visible:ring-2"
                    : "w-full rounded-none border border-border/30 bg-muted/10 px-4 py-6 pr-12 text-sm text-foreground transition-all focus-visible:border-border/60 focus-visible:ring-1 focus-visible:ring-foreground/10"
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onTogglePasswordVisibility}
                aria-label={
                  isFlare
                    ? showPassword
                      ? m.settings_webhook_hide_secret()
                      : m.settings_webhook_show_secret()
                    : undefined
                }
                className={
                  isFlare
                    ? "absolute right-0 top-0 h-11 w-11 rounded-md text-muted-foreground transition-colors hover:text-foreground"
                    : "absolute right-2 top-1/2 h-8 w-8 -translate-y-1/2 rounded-none text-muted-foreground/30 transition-colors hover:text-foreground"
                }
              >
                {showPassword ? (
                  <EyeOff size={16} strokeWidth={1.5} />
                ) : (
                  <Eye size={16} strokeWidth={1.5} />
                )}
              </Button>
            </div>
            {passwordError && (
              <p
                {...flareErrorProps("password")}
                className="text-xs text-red-500"
              >
                ! {passwordError}
              </p>
            )}
          </div>
        </div>
      </div>

      <div className={isFlare ? "space-y-5 p-4 sm:p-5" : "space-y-8 p-8"}>
        <div className="flex items-center gap-4">
          <div className="rounded-sm bg-muted/40 p-2">
            <Globe size={16} className="text-muted-foreground" />
          </div>
          <h5 className="text-sm font-medium text-foreground">
            {m.settings_email_creds_info_title()}
          </h5>
        </div>

        <div
          className={
            isFlare
              ? "grid min-w-0 grid-cols-1 gap-x-6 gap-y-5 px-0 lg:grid-cols-2"
              : "grid grid-cols-1 gap-x-16 gap-y-10 px-2 xl:grid-cols-2"
          }
        >
          <div className="space-y-4">
            <label
              htmlFor={isFlare ? flareFieldId("senderName") : undefined}
              className="text-sm text-muted-foreground"
            >
              {m.settings_email_creds_sender_name_label()}
            </label>
            <Input
              {...flareInputProps("senderName", senderNameError)}
              {...register("email.senderName" as FieldPath<TFieldValues>, {
                onChange: onFieldChange,
              })}
              placeholder={m.settings_email_creds_sender_name_ph()}
              className={
                isFlare
                  ? "h-10 w-full rounded-md border-border/60 bg-background px-3 py-2 text-sm text-foreground focus-visible:ring-2"
                  : "w-full rounded-none border border-border/30 bg-muted/10 px-4 py-6 text-sm transition-all focus-visible:border-border/60 focus-visible:ring-1 focus-visible:ring-foreground/10"
              }
            />
            {senderNameError && (
              <p
                {...flareErrorProps("senderName")}
                className="text-xs text-red-500"
              >
                ! {senderNameError}
              </p>
            )}
          </div>

          <div className="space-y-4">
            <label
              htmlFor={isFlare ? flareFieldId("senderAddress") : undefined}
              className="text-sm text-muted-foreground"
            >
              {m.settings_email_creds_sender_addr_label()}
            </label>
            <Input
              type="email"
              {...flareInputProps("senderAddress", senderAddressError)}
              {...register("email.senderAddress" as FieldPath<TFieldValues>, {
                onChange: onFieldChange,
              })}
              placeholder={m.settings_email_creds_sender_addr_ph()}
              className={
                isFlare
                  ? "h-10 w-full rounded-md border-border/60 bg-background px-3 py-2 text-sm text-foreground focus-visible:ring-2"
                  : "w-full rounded-none border border-border/30 bg-muted/10 px-4 py-6 text-sm transition-all focus-visible:border-border/60 focus-visible:ring-1 focus-visible:ring-foreground/10"
              }
            />
            {senderAddressError && (
              <p
                {...flareErrorProps("senderAddress")}
                className="text-xs text-red-500"
              >
                ! {senderAddressError}
              </p>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
