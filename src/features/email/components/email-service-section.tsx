import { useCallback, useEffect, useRef, useState } from "react";
import { useFormContext } from "react-hook-form";
import { toast } from "sonner";
import type { SystemConfig } from "@/features/config/config.schema";
import { useSettingsSecrets } from "@/features/config/hooks/use-settings-secrets";
import type { Result } from "@/lib/errors";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { m } from "@/paraglide/messages";
import { EmailCredentialsPanel } from "./email-credentials-panel";
import { EmailDocPanel } from "./email-doc-panel";
import { EmailNotificationScope } from "./email-notification-scope";
import { EmailTestToolbar } from "./email-test-toolbar";

type ConnectionStatus = "IDLE" | "TESTING" | "SUCCESS" | "ERROR";
const emailTestFields = [
  "host",
  "port",
  "username",
  "password",
  "senderAddress",
  "senderName",
] as const;

interface EmailSectionProps {
  testEmailConnection: (options: {
    data: {
      host: string;
      port: number;
      username: string;
      password: string;
      senderAddress: string;
      senderName?: string;
    };
  }) => Promise<
    Result<{ success: boolean }, { reason: "SEND_FAILED"; message: string }>
  >;
}

export function EmailServiceSection({
  testEmailConnection,
}: EmailSectionProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [status, setStatus] = useState<ConnectionStatus>("IDLE");
  const pending = useRef(false);
  const draftVersion = useRef(0);
  const mounted = useRef(false);

  const {
    register,
    setValue,
    getValues,
    watch,
    formState: { errors },
  } = useFormContext<SystemConfig>();

  const previousEmail = useRef<SystemConfig["email"]>(undefined);
  const handleFieldChange = useCallback(() => {
    const current = getValues("email");
    if (
      emailTestFields.every(
        (field) => current?.[field] === previousEmail.current?.[field],
      )
    ) {
      return;
    }
    previousEmail.current = { ...current };
    draftVersion.current += 1;
    if (!pending.current) setStatus("IDLE");
  }, [getValues]);

  useEffect(() => {
    mounted.current = true;
    previousEmail.current = { ...getValues("email") };
    const subscription = watch((_values, { name }) => {
      if (!name) {
        previousEmail.current = { ...getValues("email") };
        draftVersion.current += 1;
        if (!pending.current) setStatus("IDLE");
      } else if (name === "email" || name.startsWith("email.")) {
        handleFieldChange();
      }
    });
    return () => {
      mounted.current = false;
      draftVersion.current += 1;
      subscription.unsubscribe();
    };
  }, [getValues, handleFieldChange, watch]);

  const secretAvailable = useSettingsSecrets();
  const emailConfig = watch("email");
  const adminEmailEnabled = watch("notification.admin.channels.email") ?? true;
  const userEmailEnabled = watch("notification.user.emailEnabled") ?? true;
  const isConfigured =
    !!emailConfig?.host?.trim() &&
    !!emailConfig?.username?.trim() &&
    secretAvailable(emailConfig?.password, { path: "email.password" }) &&
    !!emailConfig?.senderAddress?.trim();

  const handleTest = async () => {
    if (!isConfigured || pending.current) return;
    pending.current = true;
    const version = draftVersion.current;
    const submittedEmail = { ...getValues("email") };
    const isCurrentDraft = () => {
      const current = getValues("email");
      return (
        mounted.current &&
        version === draftVersion.current &&
        emailTestFields.every(
          (field) => current?.[field] === submittedEmail[field],
        )
      );
    };
    setStatus("TESTING");

    try {
      const result = await testEmailConnection({
        data: {
          host: submittedEmail.host || "",
          port: submittedEmail.port || 465,
          username: submittedEmail.username || "",
          password: submittedEmail.password || "",
          senderAddress: submittedEmail.senderAddress || "",
          senderName: submittedEmail.senderName,
        },
      });

      if (!isCurrentDraft()) return;
      if (!result.error) {
        setStatus("SUCCESS");
      } else {
        setStatus("ERROR");
        toast.error(m.settings_email_test_status_error(), {
          description: result.error.message,
        });
      }
    } catch (error) {
      if (!isCurrentDraft()) return;
      setStatus("ERROR");
      toast.error(m.settings_email_test_status_error(), {
        description:
          error instanceof Error
            ? error.message
            : m.settings_email_unknown_error(),
      });
    } finally {
      pending.current = false;
      if (mounted.current && !isCurrentDraft()) setStatus("IDLE");
    }
  };

  if (isFuwari) {
    return (
      <div className="flex flex-col gap-4">
        <EmailDocPanel />

        <EmailNotificationScope
          adminEmailEnabled={adminEmailEnabled}
          userEmailEnabled={userEmailEnabled}
          onToggleAdmin={(checked) =>
            setValue("notification.admin.channels.email", checked, {
              shouldDirty: true,
              shouldTouch: true,
              shouldValidate: true,
            })
          }
          onToggleUser={(checked) =>
            setValue("notification.user.emailEnabled", checked, {
              shouldDirty: true,
              shouldTouch: true,
              shouldValidate: true,
            })
          }
        />

        <EmailCredentialsPanel<SystemConfig>
          register={register}
          showPassword={showPassword}
          hostError={errors.email?.host?.message}
          portError={errors.email?.port?.message}
          usernameError={errors.email?.username?.message}
          passwordError={errors.email?.password?.message}
          senderNameError={errors.email?.senderName?.message}
          senderAddressError={errors.email?.senderAddress?.message}
          onTogglePasswordVisibility={() => setShowPassword((prev) => !prev)}
          onFieldChange={handleFieldChange}
        />

        <EmailTestToolbar
          status={status}
          isConfigured={isConfigured}
          onTest={handleTest}
        />
      </div>
    );
  }

  return (
    <div
      className={
        isFlare
          ? "space-y-6"
          : "space-y-12 animate-in fade-in slide-in-from-bottom-2 duration-700"
      }
    >
      <EmailDocPanel />

      <div
        className={
          isFlare
            ? "overflow-hidden rounded-lg border border-border/60 bg-card divide-y divide-border/50"
            : "border border-border/30 bg-background/50 overflow-hidden divide-y divide-border/20"
        }
      >
        <EmailNotificationScope
          adminEmailEnabled={adminEmailEnabled}
          userEmailEnabled={userEmailEnabled}
          onToggleAdmin={(checked) =>
            setValue("notification.admin.channels.email", checked, {
              shouldDirty: true,
              shouldTouch: true,
              shouldValidate: true,
            })
          }
          onToggleUser={(checked) =>
            setValue("notification.user.emailEnabled", checked, {
              shouldDirty: true,
              shouldTouch: true,
              shouldValidate: true,
            })
          }
        />

        <EmailCredentialsPanel<SystemConfig>
          register={register}
          showPassword={showPassword}
          hostError={errors.email?.host?.message}
          portError={errors.email?.port?.message}
          usernameError={errors.email?.username?.message}
          passwordError={errors.email?.password?.message}
          senderNameError={errors.email?.senderName?.message}
          senderAddressError={errors.email?.senderAddress?.message}
          onTogglePasswordVisibility={() => setShowPassword((prev) => !prev)}
          onFieldChange={handleFieldChange}
        />

        <EmailTestToolbar
          status={status}
          isConfigured={isConfigured}
          onTest={handleTest}
        />
      </div>
    </div>
  );
}
