import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  Mail,
  Send,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { useFormContext } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  testCloudflareAlertEmailFn,
  testCloudflareAlertWebhookFn,
  testCloudflareConnectionFn,
} from "@/features/cloudflare-usage/api/cloudflare-usage.api";
import type { CfService } from "@/features/cloudflare-usage/cloudflare-usage.schema";
import {
  getCloudflareServiceDescription,
  getCloudflareServiceLabel,
  getCloudflareWebhookTestError,
} from "@/features/cloudflare-usage/cloudflare-usage.ui";
import { SecretInput } from "@/features/config/components/secret-input";
import type { SystemConfig } from "@/features/config/config.schema";
import { prepareSettingsTestInput } from "@/features/config/config-draft-state";
import { useSettingsSecrets } from "@/features/config/hooks/use-settings-secrets";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";

type ConnectionStatus = "idle" | "testing" | "success" | "error";

type ThresholdFieldName =
  | "workersRequestsPct"
  | "d1RowsReadPct"
  | "r2StoragePct"
  | "kvReadPct"
  | "kvWritePct"
  | "kvStoragePct"
  | "queuesMessagesPct"
  | "workflowsInvocationsPct"
  | "workersAiPct"
  | "durableObjectsRequestsPct";

/** 告警阈值字段 → 服务 ID（与 thresholdForService 的映射保持一致） */
const THRESHOLD_FIELDS: Array<{
  name: ThresholdFieldName;
  serviceId: CfService;
}> = [
  {
    name: "workersRequestsPct",
    serviceId: "workers",
  },
  { name: "d1RowsReadPct", serviceId: "d1" },
  { name: "r2StoragePct", serviceId: "r2" },
  { name: "kvReadPct", serviceId: "kv" },
  { name: "kvWritePct", serviceId: "kvWrites" },
  { name: "kvStoragePct", serviceId: "kvStorage" },
  { name: "queuesMessagesPct", serviceId: "queues" },
  {
    name: "workflowsInvocationsPct",
    serviceId: "workflows",
  },
  { name: "workersAiPct", serviceId: "workersAi" },
  {
    name: "durableObjectsRequestsPct",
    serviceId: "durableObjects",
  },
];

export function CloudflareAnalyticsSettingsSection() {
  const { register, watch } = useFormContext<SystemConfig>();
  const client = useQueryClient();
  const secretAvailable = useSettingsSecrets();
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>("idle");
  const [connectionError, setConnectionError] = useState<string | null>(null);

  const apiToken = watch("cloudflareAnalytics.apiToken") ?? "";

  const emailHost = watch("email.host") ?? "";
  const emailPort = watch("email.port");
  const emailUsername = watch("email.username") ?? "";
  const emailPassword = watch("email.password") ?? "";
  const emailSender = watch("email.senderAddress") ?? "";
  const isEmailConfigured = !!(
    emailHost.trim() &&
    emailPort &&
    emailUsername.trim() &&
    secretAvailable(emailPassword, { path: "email.password" }) &&
    emailSender.trim()
  );

  const webhooks = watch("notification.webhooks") ?? [];
  const hasEnabledWebhook = webhooks.some(
    (w: { enabled?: boolean }) => w.enabled,
  );

  const isConfigured = secretAvailable(apiToken, {
    path: "cloudflareAnalytics.apiToken",
  });

  const testMutation = useMutation({
    mutationFn: () => {
      const prepared = prepareSettingsTestInput(client, "cloudflareAnalytics", {
        cloudflareAnalytics: { apiToken },
      });
      return testCloudflareConnectionFn({
        data: {
          apiToken: prepared.config.cloudflareAnalytics?.apiToken ?? "",
          expectedRevision: prepared.expectedRevision,
          secrets: prepared.secrets,
        },
      });
    },
    onMutate: () => {
      setConnectionStatus("testing");
      setConnectionError(null);
    },
    onSuccess: (result: { error?: string }) => {
      if (result.error) {
        setConnectionStatus("error");
        setConnectionError(result.error);
      } else {
        setConnectionStatus("success");
        toast.success(m.settings_cloudflare_toast_connected());
      }
    },
    onError: (error: unknown) => {
      setConnectionStatus("error");
      setConnectionError(
        error instanceof Error ? error.message : String(error),
      );
    },
  });

  const testEmailMutation = useMutation({
    mutationFn: () => testCloudflareAlertEmailFn({ data: undefined }),
    onSuccess: (result: { success: boolean; error?: string }) => {
      if (result.success) {
        toast.success(m.settings_cloudflare_toast_email_sent());
      } else {
        toast.error(m.settings_cloudflare_toast_email_failed(), {
          description: result.error,
        });
      }
    },
    onError: (error: unknown) => {
      toast.error(m.settings_cloudflare_toast_email_failed(), {
        description: error instanceof Error ? error.message : String(error),
      });
    },
  });

  const testWebhookMutation = useMutation({
    mutationFn: () => testCloudflareAlertWebhookFn({ data: undefined }),
    onSuccess: (result: {
      success: boolean;
      error?: string;
      results?: Array<{ name: string; success: boolean; error?: string }>;
    }) => {
      if (result.success) {
        toast.success(m.settings_cloudflare_toast_webhook_sent());
      } else if (result.results) {
        const failed = result.results.filter((r) => !r.success);
        if (failed.length > 0) {
          toast.error(
            m.settings_cloudflare_toast_webhook_partial_failed({
              count: failed.length,
            }),
            {
              description: failed
                .map((r) => `${r.name}: ${r.error}`)
                .join("\n"),
            },
          );
        } else {
          toast.success(m.settings_cloudflare_toast_webhook_sent());
        }
      } else {
        toast.error(m.settings_cloudflare_toast_webhook_failed(), {
          description: getCloudflareWebhookTestError(result.error),
        });
      }
    },
    onError: (error: unknown) => {
      toast.error(m.settings_cloudflare_toast_webhook_failed(), {
        description: error instanceof Error ? error.message : String(error),
      });
    },
  });

  const handleTest = () => {
    if (!isConfigured) return;
    testMutation.mutate();
  };

  const inputClassName = isFlare
    ? "h-10 w-full rounded-md border-border/60 bg-background px-3 py-2 text-sm focus-visible:ring-2"
    : "w-full rounded-none border border-border/30 bg-muted/10 px-4 py-6 text-sm text-foreground transition-all focus-visible:border-border/60 focus-visible:ring-1 focus-visible:ring-foreground/10";

  if (isFuwari) {
    return (
      <FuwariCloudflareAnalyticsSettingsSection
        register={register}
        apiToken={apiToken}
        isConfigured={isConfigured}
        connectionStatus={connectionStatus}
        connectionError={connectionError}
        onTest={handleTest}
        isTesting={testMutation.isPending}
        isEmailConfigured={isEmailConfigured}
        testEmailPending={testEmailMutation.isPending}
        onTestEmail={() => testEmailMutation.mutate()}
        hasEnabledWebhook={hasEnabledWebhook}
        testWebhookPending={testWebhookMutation.isPending}
        onTestWebhook={() => testWebhookMutation.mutate()}
      />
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
      {/* General Settings */}
      <div
        className={
          isFlare
            ? "space-y-5 rounded-lg border border-border/60 bg-card p-4 sm:p-5"
            : "space-y-6 p-8"
        }
      >
        <div className="flex items-center gap-4">
          <div className="rounded-sm bg-muted/40 p-2">
            <ExternalLink size={16} className="text-muted-foreground" />
          </div>
          <div className="space-y-1">
            <h5 className="text-sm font-medium text-foreground">
              {m.settings_cloudflare_api_title()}
            </h5>
            <p className="text-xs text-muted-foreground">
              {m.settings_cloudflare_api_desc()}
            </p>
          </div>
        </div>

        <div
          className={
            isFlare
              ? "space-y-2 rounded-md border border-border/60 bg-background/50 p-4"
              : "space-y-2 rounded-none border border-border/20 bg-muted/20 p-4"
          }
        >
          <p className="text-xs text-muted-foreground">
            {m.settings_cloudflare_account_id_note({
              variable: "CLOUDFLARE_ACCOUNT_ID",
            })}
          </p>
        </div>

        <div className="space-y-4">
          <label
            htmlFor="cf-analytics-api-token"
            className="text-sm text-muted-foreground"
          >
            {m.settings_cloudflare_api_token_label()}
          </label>
          <div className="relative group/input">
            <SecretInput
              id="cf-analytics-api-token"
              type="password"
              placeholder={m.settings_cloudflare_api_token_ph()}
              {...register("cloudflareAnalytics.apiToken")}
              className={inputClassName}
            />
            <KeyRound
              size={14}
              className="absolute right-4 top-1/2 -translate-y-1/2 text-muted-foreground/30"
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {m.settings_cloudflare_api_token_desc()}
          </p>
        </div>

        {/* Test Connection */}
        <div className="flex flex-wrap items-center gap-3 pt-4">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!isConfigured || connectionStatus === "testing"}
            onClick={handleTest}
            className={
              isFlare
                ? "h-9 rounded-md border-border/60 px-3 text-sm"
                : "rounded-none border-border/30 text-xs font-mono uppercase tracking-wider"
            }
          >
            {connectionStatus === "testing" ? (
              <>
                <Loader2 size={12} className="animate-spin mr-2" />
                {m.settings_cloudflare_test_testing()}
              </>
            ) : (
              m.settings_cloudflare_test_btn()
            )}
          </Button>

          {connectionStatus === "success" && (
            <div
              role="status"
              aria-live="polite"
              className="flex min-w-0 items-center gap-2 text-xs text-green-600"
            >
              <CheckCircle2 size={12} />
              {m.settings_cloudflare_test_success()}
            </div>
          )}
          {connectionStatus === "error" && (
            <div
              role="alert"
              className="flex min-w-0 items-center gap-2 text-xs text-red-500"
            >
              <XCircle size={12} />
              {connectionError ?? m.settings_cloudflare_test_error()}
            </div>
          )}
        </div>
      </div>

      {/* Alert Settings */}
      <div
        className={
          isFlare
            ? "space-y-5 rounded-lg border border-border/60 bg-card p-4 sm:p-5"
            : "space-y-6 p-8 border-t border-border/20"
        }
      >
        <div className="flex items-center gap-4">
          <div className="rounded-sm bg-muted/40 p-2">
            <CheckCircle2 size={16} className="text-muted-foreground" />
          </div>
          <div className="space-y-1">
            <h5 className="text-sm font-medium text-foreground">
              {m.settings_cloudflare_alert_title()}
            </h5>
            <p className="text-xs text-muted-foreground">
              {m.settings_cloudflare_alert_desc()}
            </p>
          </div>
        </div>

        <div className="space-y-4">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              {...register("cloudflareAnalytics.alert.enabled")}
              className="rounded-none border-border/30"
            />
            <span className="text-sm text-foreground">
              {m.settings_cloudflare_alert_enabled()}
            </span>
          </label>
        </div>

        <div
          className={
            isFlare
              ? "grid grid-cols-1 gap-4 lg:grid-cols-2"
              : "grid grid-cols-1 gap-4 sm:grid-cols-2"
          }
        >
          {/* Email Notification */}
          <div className="space-y-3">
            <label
              className={`flex items-center gap-3 ${isEmailConfigured ? "cursor-pointer" : "cursor-not-allowed opacity-50"}`}
            >
              <input
                type="checkbox"
                {...register("cloudflareAnalytics.alert.emailEnabled")}
                disabled={!isEmailConfigured}
                className="rounded-none border-border/30"
              />
              <span className="text-sm text-muted-foreground">
                {m.settings_cloudflare_alert_email()}
              </span>
            </label>
            {!isEmailConfigured && (
              <p
                className={
                  isFlare
                    ? "pl-6 text-sm leading-6 text-muted-foreground"
                    : "text-[10px] text-muted-foreground pl-6"
                }
              >
                {m.settings_cloudflare_alert_email_required()}
              </p>
            )}
            <div className="pl-6">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!isEmailConfigured || testEmailMutation.isPending}
                onClick={() => testEmailMutation.mutate()}
                className={
                  isFlare
                    ? "h-9 rounded-md border-border/60 px-3 text-sm"
                    : "rounded-none border-border/30 text-[10px] font-mono uppercase tracking-wider"
                }
              >
                {testEmailMutation.isPending ? (
                  <Loader2 size={10} className="animate-spin mr-1" />
                ) : (
                  <Mail size={10} className="mr-1" />
                )}
                {m.settings_cloudflare_alert_email_test()}
              </Button>
            </div>
          </div>

          {/* Webhook Notification */}
          <div className="space-y-3">
            <label
              className={`flex items-center gap-3 ${hasEnabledWebhook ? "cursor-pointer" : "cursor-not-allowed opacity-50"}`}
            >
              <input
                type="checkbox"
                {...register("cloudflareAnalytics.alert.webhookEnabled")}
                disabled={!hasEnabledWebhook}
                className="rounded-none border-border/30"
              />
              <span className="text-sm text-muted-foreground">
                {m.settings_cloudflare_alert_webhook()}
              </span>
            </label>
            {!hasEnabledWebhook && (
              <p
                className={
                  isFlare
                    ? "pl-6 text-sm leading-6 text-muted-foreground"
                    : "text-[10px] text-muted-foreground pl-6"
                }
              >
                {m.settings_cloudflare_alert_webhook_required()}
              </p>
            )}
            <div className="pl-6">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!hasEnabledWebhook || testWebhookMutation.isPending}
                onClick={() => testWebhookMutation.mutate()}
                className={
                  isFlare
                    ? "h-9 rounded-md border-border/60 px-3 text-sm"
                    : "rounded-none border-border/30 text-[10px] font-mono uppercase tracking-wider"
                }
              >
                {testWebhookMutation.isPending ? (
                  <Loader2 size={10} className="animate-spin mr-1" />
                ) : (
                  <Send size={10} className="mr-1" />
                )}
                {m.settings_cloudflare_alert_webhook_test()}
              </Button>
            </div>
          </div>
        </div>

        {/* Threshold Settings */}
        <div className="space-y-4 border-t border-border/20 pt-4">
          <p className="text-xs text-muted-foreground">
            {m.settings_cloudflare_thresholds_desc()}
          </p>
          <div
            className={
              isFlare
                ? "grid grid-cols-1 gap-x-6 gap-y-3 lg:grid-cols-2"
                : "grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2"
            }
          >
            {THRESHOLD_FIELDS.map(({ name, serviceId }) => {
              const fieldPath: `cloudflareAnalytics.alert.thresholds.${ThresholdFieldName}` = `cloudflareAnalytics.alert.thresholds.${name}`;
              return (
                <div
                  key={name}
                  className="flex items-center justify-between gap-2"
                >
                  <label
                    htmlFor={`cloudflare-threshold-${name}`}
                    className="min-w-0 break-words text-xs text-muted-foreground cursor-help"
                    title={getCloudflareServiceDescription(serviceId)}
                  >
                    {getCloudflareServiceLabel(serviceId)}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      id={`cloudflare-threshold-${name}`}
                      type="number"
                      min={0}
                      max={100}
                      step={5}
                      {...register(fieldPath, { valueAsNumber: true })}
                      className={
                        isFlare
                          ? "h-9 w-16 rounded-md border border-border/60 bg-background px-2 text-center text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2"
                          : "w-14 h-7 text-center text-xs font-mono bg-transparent border border-border/30 rounded-sm focus:outline-none focus:border-foreground/50"
                      }
                    />
                    <span className="text-xs text-muted-foreground">%</span>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="space-y-1 pt-1">
            {THRESHOLD_FIELDS.map(({ serviceId }) => (
              <p
                key={serviceId}
                className={
                  isFlare
                    ? "text-sm leading-6 text-muted-foreground"
                    : "text-[10px] leading-relaxed text-muted-foreground"
                }
              >
                <span
                  className={
                    isFlare
                      ? "font-medium text-foreground"
                      : "font-mono uppercase tracking-wider"
                  }
                >
                  {getCloudflareServiceLabel(serviceId)}
                </span>
                {" · "}
                {getCloudflareServiceDescription(serviceId)}
              </p>
            ))}
          </div>
        </div>
      </div>
      <div
        className={
          isFlare
            ? "space-y-3 rounded-lg border border-border/60 bg-card p-4 sm:p-5"
            : "space-y-3 p-8"
        }
      >
        <div className="flex items-center gap-3">
          <h5 className="text-sm font-medium text-foreground">
            {m.settings_cloudflare_doc_title()}
          </h5>
          <ExternalLink size={12} className="text-muted-foreground" />
        </div>
        <div className="text-sm text-muted-foreground leading-relaxed space-y-2">
          <p>
            {m.settings_cloudflare_doc_step1_before_link()}{" "}
            <a
              href="https://dash.cloudflare.com/profile/api-tokens"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-foreground"
            >
              Cloudflare API Tokens
            </a>{" "}
            {m.settings_cloudflare_doc_step1_after_link()}
          </p>
          <p>{m.settings_cloudflare_doc_step2()}</p>
          <p>
            {m.settings_cloudflare_doc_step3({
              variable: "CLOUDFLARE_ACCOUNT_ID",
            })}
          </p>
          <p>{m.settings_cloudflare_doc_step4()}</p>
        </div>
      </div>
    </div>
  );
}

function FuwariCloudflareAnalyticsSettingsSection({
  register,
  apiToken: _apiToken,
  isConfigured,
  connectionStatus,
  connectionError,
  onTest,
  isTesting,
  isEmailConfigured,
  testEmailPending,
  onTestEmail,
  hasEnabledWebhook,
  testWebhookPending,
  onTestWebhook,
}: {
  register: ReturnType<typeof useFormContext<SystemConfig>>["register"];
  apiToken: string;
  isConfigured: boolean;
  connectionStatus: ConnectionStatus;
  connectionError: string | null;
  onTest: () => void;
  isTesting: boolean;
  isEmailConfigured: boolean;
  testEmailPending: boolean;
  onTestEmail: () => void;
  hasEnabledWebhook: boolean;
  testWebhookPending: boolean;
  onTestWebhook: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {/* General Settings */}
      <div className="fuwari-card-base p-4 sm:p-5 md:p-6 fuwari-onload-animation">
        <div className="flex items-center gap-4 mb-5">
          <div className="h-10 w-10 rounded-xl bg-(--fuwari-btn-regular-bg) flex items-center justify-center shrink-0">
            <ExternalLink size={18} className="fuwari-text-50" />
          </div>
          <div className="space-y-0.5">
            <h5 className="text-base font-bold fuwari-text-90">
              {m.settings_cloudflare_api_title()}
            </h5>
            <p className="text-xs sm:text-sm fuwari-text-50">
              {m.settings_cloudflare_api_desc()}
            </p>
          </div>
        </div>

        <div className="mb-5 rounded-xl bg-(--fuwari-btn-regular-bg) p-4">
          <p className="text-xs sm:text-sm fuwari-text-50">
            {m.settings_cloudflare_account_id_note({
              variable: "CLOUDFLARE_ACCOUNT_ID",
            })}
          </p>
        </div>

        <label className="block space-y-2">
          <span className="block text-sm font-bold fuwari-text-75">
            {m.settings_cloudflare_api_token_label()}
          </span>
          <div className="relative">
            <SecretInput
              id="cf-analytics-api-token"
              type="password"
              placeholder={m.settings_cloudflare_api_token_ph()}
              {...register("cloudflareAnalytics.apiToken")}
              className="pr-10"
            />
            <KeyRound
              size={14}
              className="absolute right-4 top-1/2 -translate-y-1/2 text-muted-foreground/30"
            />
          </div>
          <span className="block text-xs sm:text-sm fuwari-text-50">
            {m.settings_cloudflare_api_token_desc()}
          </span>
        </label>

        {/* Test Connection */}
        <div className="mt-4 flex items-center gap-4">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!isConfigured || isTesting}
            onClick={onTest}
            className="h-9 rounded-xl px-4 text-xs font-medium fuwari-text-75 hover:text-(--fuwari-primary)"
          >
            {isTesting ? (
              <>
                <Loader2 size={12} className="animate-spin mr-2" />
                {m.settings_cloudflare_test_testing()}
              </>
            ) : (
              m.settings_cloudflare_test_btn()
            )}
          </Button>

          {connectionStatus === "success" && (
            <div className="flex items-center gap-2 text-xs font-medium text-green-600">
              <CheckCircle2 size={12} />
              {m.settings_cloudflare_test_success()}
            </div>
          )}
          {connectionStatus === "error" && (
            <div className="flex items-center gap-2 text-xs font-medium text-red-500">
              <XCircle size={12} />
              {connectionError ?? m.settings_cloudflare_test_error()}
            </div>
          )}
        </div>
      </div>

      {/* Alert Settings */}
      <div className="fuwari-card-base p-4 sm:p-5 md:p-6 fuwari-onload-animation">
        <div className="flex items-center gap-4 mb-5">
          <div className="h-10 w-10 rounded-xl bg-(--fuwari-btn-regular-bg) flex items-center justify-center shrink-0">
            <CheckCircle2 size={18} className="fuwari-text-50" />
          </div>
          <div className="space-y-0.5">
            <h5 className="text-base font-bold fuwari-text-90">
              {m.settings_cloudflare_alert_title()}
            </h5>
            <p className="text-xs sm:text-sm fuwari-text-50">
              {m.settings_cloudflare_alert_desc()}
            </p>
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            {...register("cloudflareAnalytics.alert.enabled")}
            className="h-4 w-4 rounded accent-(--fuwari-primary)"
          />
          <span className="text-sm font-bold fuwari-text-90">
            {m.settings_cloudflare_alert_enabled()}
          </span>
        </label>

        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {/* Email Notification */}
          <div className="rounded-xl bg-(--fuwari-btn-regular-bg) p-4">
            <label
              className={cn(
                "flex items-center gap-3",
                isEmailConfigured
                  ? "cursor-pointer"
                  : "cursor-not-allowed opacity-50",
              )}
            >
              <input
                type="checkbox"
                {...register("cloudflareAnalytics.alert.emailEnabled")}
                disabled={!isEmailConfigured}
                className="h-4 w-4 rounded accent-(--fuwari-primary)"
              />
              <span className="text-sm font-bold fuwari-text-75">
                {m.settings_cloudflare_alert_email()}
              </span>
            </label>
            {!isEmailConfigured && (
              <p className="mt-1 text-xs fuwari-text-50">
                {m.settings_cloudflare_alert_email_required()}
              </p>
            )}
            <div className="mt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!isEmailConfigured || testEmailPending}
                onClick={onTestEmail}
                className="h-8 rounded-lg px-3 text-xs font-medium fuwari-text-75 hover:text-(--fuwari-primary)"
              >
                {testEmailPending ? (
                  <Loader2 size={10} className="animate-spin mr-1" />
                ) : (
                  <Mail size={10} className="mr-1" />
                )}
                {m.settings_cloudflare_alert_email_test()}
              </Button>
            </div>
          </div>

          {/* Webhook Notification */}
          <div className="rounded-xl bg-(--fuwari-btn-regular-bg) p-4">
            <label
              className={cn(
                "flex items-center gap-3",
                hasEnabledWebhook
                  ? "cursor-pointer"
                  : "cursor-not-allowed opacity-50",
              )}
            >
              <input
                type="checkbox"
                {...register("cloudflareAnalytics.alert.webhookEnabled")}
                disabled={!hasEnabledWebhook}
                className="h-4 w-4 rounded accent-(--fuwari-primary)"
              />
              <span className="text-sm font-bold fuwari-text-75">
                {m.settings_cloudflare_alert_webhook()}
              </span>
            </label>
            {!hasEnabledWebhook && (
              <p className="mt-1 text-xs fuwari-text-50">
                {m.settings_cloudflare_alert_webhook_required()}
              </p>
            )}
            <div className="mt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!hasEnabledWebhook || testWebhookPending}
                onClick={onTestWebhook}
                className="h-8 rounded-lg px-3 text-xs font-medium fuwari-text-75 hover:text-(--fuwari-primary)"
              >
                {testWebhookPending ? (
                  <Loader2 size={10} className="animate-spin mr-1" />
                ) : (
                  <Send size={10} className="mr-1" />
                )}
                {m.settings_cloudflare_alert_webhook_test()}
              </Button>
            </div>
          </div>
        </div>

        {/* Threshold Settings */}
        <div className="mt-5 pt-5 border-t border-(--fuwari-input-border)">
          <p className="text-xs sm:text-sm fuwari-text-50 mb-4">
            {m.settings_cloudflare_thresholds_desc()}
          </p>
          <div className="grid grid-cols-1 gap-y-3 sm:grid-cols-2 sm:gap-x-6">
            {THRESHOLD_FIELDS.map(({ name, serviceId }) => {
              const fieldPath: `cloudflareAnalytics.alert.thresholds.${ThresholdFieldName}` = `cloudflareAnalytics.alert.thresholds.${name}`;
              return (
                <div
                  key={name}
                  className="flex items-center justify-between gap-2"
                >
                  <label
                    className="text-xs sm:text-sm fuwari-text-50 cursor-help"
                    title={getCloudflareServiceDescription(serviceId)}
                  >
                    {getCloudflareServiceLabel(serviceId)}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={5}
                      {...register(fieldPath, { valueAsNumber: true })}
                      className="h-8 w-16 rounded-lg border border-(--fuwari-input-border) bg-(--fuwari-input-bg) px-2 text-center text-xs font-semibold fuwari-text-90 focus:outline-none focus:border-(--fuwari-primary)/50"
                    />
                    <span className="text-xs fuwari-text-50">%</span>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-4 space-y-1 pt-1">
            {THRESHOLD_FIELDS.map(({ serviceId }) => (
              <p
                key={serviceId}
                className="text-xs leading-relaxed fuwari-text-30"
              >
                <span className="fuwari-text-50">
                  {getCloudflareServiceLabel(serviceId)}
                </span>
                {" · "}
                {getCloudflareServiceDescription(serviceId)}
              </p>
            ))}
          </div>
        </div>
      </div>

      {/* 配置说明 */}
      <div className="fuwari-card-base p-4 sm:p-5 md:p-6 fuwari-onload-animation">
        <div className="flex items-center gap-3">
          <h5 className="text-sm font-bold fuwari-text-75">
            {m.settings_cloudflare_doc_title()}
          </h5>
          <ExternalLink size={12} className="fuwari-text-30" />
        </div>
        <div className="mt-3 space-y-2 text-xs sm:text-sm fuwari-text-50 leading-relaxed">
          <p>
            {m.settings_cloudflare_doc_step1_before_link()}{" "}
            <a
              href="https://dash.cloudflare.com/profile/api-tokens"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-(--fuwari-primary)"
            >
              Cloudflare API Tokens
            </a>{" "}
            {m.settings_cloudflare_doc_step1_after_link()}
          </p>
          <p>{m.settings_cloudflare_doc_step2()}</p>
          <p>
            {m.settings_cloudflare_doc_step3({
              variable: "CLOUDFLARE_ACCOUNT_ID",
            })}
          </p>
          <p>{m.settings_cloudflare_doc_step4()}</p>
        </div>
      </div>
    </div>
  );
}
