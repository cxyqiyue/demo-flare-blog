import { Globe, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useFieldArray, useFormContext } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { SystemConfig } from "@/features/config/config.schema";
import type { TelegramChat } from "@/features/webhook/api/telegram";
import { useWebhookConnection } from "@/features/webhook/hooks/use-webhook-connection";
import type { NotificationWebhookEventType } from "@/features/webhook/webhook.schema";
import { isFlare, isFuwari } from "@/lib/theme-mode";
import { cn } from "@/lib/utils";
import { m } from "@/paraglide/messages";
import { WebhookDocPanel } from "./webhook-doc-panel";
import { WebhookEndpointCard } from "./webhook-endpoint-card";
import { createWebhookEndpoint } from "./webhook-settings.helpers";

export function WebhookSettingsSection() {
  const [visibleSecrets, setVisibleSecrets] = useState<Record<string, boolean>>(
    {},
  );
  const [telegramChats, setTelegramChats] = useState<
    Record<string, TelegramChat[]>
  >({});
  const {
    register,
    control,
    watch,
    setValue,
    getValues,
    formState: { errors },
  } = useFormContext<SystemConfig>();
  const {
    testWebhook,
    isTesting,
    testingEndpointId,
    listTelegramChats,
    isFindingChats,
  } = useWebhookConnection();
  const { fields, append, remove } = useFieldArray({
    control,
    name: "notification.webhooks",
  });

  const [findingChats, setFindingChats] = useState(false);
  const lookupPendingRef = useRef(false);
  const mountedRef = useRef(false);
  const chatDraftsRef = useRef(
    new Map<string, { input: string; revision: number }>(),
  );
  const revisionRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    const updateDrafts = (reset = false) => {
      const next = new Map<string, { input: string; revision: number }>();
      const invalid = new Set<string>();
      for (const endpoint of getValues("notification.webhooks") ?? []) {
        const input = JSON.stringify([
          endpoint.type ?? "generic",
          endpoint.botToken ?? "",
        ]);
        const previous = chatDraftsRef.current.get(endpoint.id);
        const changed = reset || previous?.input !== input;
        if (changed) invalid.add(endpoint.id);
        next.set(endpoint.id, {
          input,
          revision:
            !reset && previous?.input === input
              ? previous.revision
              : ++revisionRef.current,
        });
      }
      for (const id of chatDraftsRef.current.keys()) {
        if (!next.has(id)) invalid.add(id);
      }
      chatDraftsRef.current = next;
      if (invalid.size || reset) {
        setTelegramChats((current) =>
          Object.fromEntries(
            Object.entries(current).filter(
              ([id]) => !reset && !invalid.has(id),
            ),
          ),
        );
      }
    };
    updateDrafts();
    const subscription = watch((_values, { name }) => {
      if (
        !name ||
        name === "notification" ||
        name === "notification.webhooks" ||
        name.startsWith("notification.webhooks.")
      ) {
        updateDrafts(!name);
      }
    });
    return () => {
      subscription.unsubscribe();
      mountedRef.current = false;
      chatDraftsRef.current.clear();
    };
  }, [getValues, watch]);

  const webhookFields = watch("notification.webhooks") ?? [];
  const adminWebhookEnabled =
    watch("notification.admin.channels.webhook") ?? true;
  const enabledCount = webhookFields.filter(
    (endpoint) => endpoint.enabled,
  ).length;

  const toggleSecretVisibility = (key: string) => {
    setVisibleSecrets((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const toggleEvent = (
    endpointIndex: number,
    eventType: NotificationWebhookEventType,
    checked: boolean,
  ) => {
    const current = webhookFields[endpointIndex]?.events ?? [];
    const next = checked
      ? [...new Set([...current, eventType])]
      : current.filter((event) => event !== eventType);

    setValue(`notification.webhooks.${endpointIndex}.events`, next, {
      shouldDirty: true,
      shouldTouch: true,
      shouldValidate: true,
    });
  };

  const handleFindTelegramChats = async (endpointIndex: number) => {
    const endpoint = getValues(`notification.webhooks.${endpointIndex}`);
    if (!endpoint || endpoint.type !== "telegram" || lookupPendingRef.current)
      return;
    const endpointId = endpoint.id;
    const revision = chatDraftsRef.current.get(endpointId)?.revision;
    const isCurrent = () =>
      mountedRef.current &&
      revision !== undefined &&
      chatDraftsRef.current.get(endpointId)?.revision === revision;
    lookupPendingRef.current = true;
    setFindingChats(true);
    // Retrying must not leave an earlier lookup's selectable chats visible.
    setTelegramChats((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([id]) => id !== endpointId),
      ),
    );
    try {
      const chats = await listTelegramChats({
        data: {
          token: endpoint.botToken ?? "",
          endpoint: { ...endpoint, events: [...endpoint.events] },
        },
      });
      if (!isCurrent()) return;
      setTelegramChats((current) => ({ ...current, [endpointId]: chats }));
      if (chats.length === 0) toast.info(m.settings_webhook_chats_empty());
    } catch (error) {
      if (!isCurrent()) return;
      toast.error(
        error instanceof Error
          ? error.message
          : m.settings_webhook_toast_test_fail(),
      );
    } finally {
      lookupPendingRef.current = false;
      if (mountedRef.current) setFindingChats(false);
    }
  };

  const handleTestWebhook = async (endpointIndex: number) => {
    const endpoint = getValues(`notification.webhooks.${endpointIndex}`);

    if (!endpoint) {
      return;
    }

    try {
      await testWebhook({
        data: {
          endpoint,
        },
      });
      toast.success(m.settings_webhook_toast_test_sent());
    } catch (error) {
      if (error instanceof Error) {
        toast.error(
          m.settings_webhook_toast_test_fail_msg({ message: error.message }),
        );
      } else {
        toast.error(m.settings_webhook_toast_test_fail());
      }
    }
  };

  if (isFuwari) {
    return (
      <div className="flex flex-col gap-4">
        <WebhookDocPanel />

        <div className="fuwari-card-base flex flex-col gap-5 p-4 sm:p-5 md:p-6 fuwari-onload-animation">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-(--fuwari-btn-regular-bg)">
                <Globe size={18} className="fuwari-text-50" />
              </div>
              <div className="space-y-0.5">
                <h5 className="text-base font-bold fuwari-text-90">
                  {m.settings_webhook_endpoints_title()}
                </h5>
                <p className="text-xs sm:text-sm fuwari-text-50">
                  {m.settings_webhook_endpoints_summary({
                    enabledCount,
                    totalCount: fields.length,
                  })}
                </p>
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() => append(createWebhookEndpoint())}
              className="h-10 gap-2 rounded-xl px-5 text-sm font-medium fuwari-text-75 hover:text-(--fuwari-primary)"
            >
              <Plus size={16} />
              {m.settings_webhook_btn_add()}
            </Button>
          </div>

          <label className="flex cursor-pointer items-start gap-4 rounded-xl border border-(--fuwari-input-border) bg-(--fuwari-btn-regular-bg)/40 p-4 transition-colors hover:border-(--fuwari-primary)/40">
            <Checkbox
              checked={adminWebhookEnabled}
              onCheckedChange={(checked) =>
                setValue("notification.admin.channels.webhook", checked, {
                  shouldDirty: true,
                  shouldTouch: true,
                  shouldValidate: true,
                })
              }
            />
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm font-bold fuwari-text-90">
                {m.settings_webhook_global_enable_label()}
              </p>
              <p className="text-xs break-all sm:text-sm fuwari-text-50">
                {m.settings_webhook_global_enable_desc()}
              </p>
            </div>
          </label>

          {fields.length === 0 ? (
            <div className="rounded-xl border border-dashed border-(--fuwari-input-border) bg-(--fuwari-btn-regular-bg) p-10 text-center">
              <p className="text-base font-bold fuwari-text-90">
                {m.settings_webhook_empty_title()}
              </p>
              <p className="mt-2 text-xs sm:text-sm fuwari-text-50">
                {m.settings_webhook_empty_desc()}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {fields.map((field, index) => {
                const endpoint = webhookFields[index] ?? field;
                const fieldError = errors.notification?.webhooks?.[index];

                return (
                  <WebhookEndpointCard<SystemConfig>
                    key={field.id}
                    index={index}
                    endpoint={endpoint}
                    register={register}
                    visibleSecret={
                      !!visibleSecrets[
                        `${field.id}:${endpoint.type ?? "generic"}`
                      ]
                    }
                    fieldError={fieldError}
                    isTesting={isTesting}
                    testingEndpointId={testingEndpointId}
                    onTest={() => handleTestWebhook(index)}
                    onRemove={() => remove(index)}
                    onToggleEnabled={(checked) =>
                      setValue(
                        `notification.webhooks.${index}.enabled`,
                        checked,
                        {
                          shouldDirty: true,
                          shouldTouch: true,
                          shouldValidate: true,
                        },
                      )
                    }
                    onToggleSecretVisibility={() =>
                      toggleSecretVisibility(
                        `${field.id}:${endpoint.type ?? "generic"}`,
                      )
                    }
                    chats={telegramChats[endpoint.id] ?? []}
                    hasSearchedChats={endpoint.id in telegramChats}
                    isFindingChats={isFindingChats || findingChats}
                    onFindChats={() => handleFindTelegramChats(index)}
                    onSelectChat={(chatId) =>
                      setValue(
                        `notification.webhooks.${index}.chatId`,
                        chatId,
                        {
                          shouldDirty: true,
                          shouldTouch: true,
                          shouldValidate: true,
                        },
                      )
                    }
                    onToggleEvent={(eventType, checked) =>
                      toggleEvent(index, eventType, checked)
                    }
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "space-y-12 animate-in fade-in slide-in-from-bottom-2 duration-700",
        isFlare && "space-y-6 font-sans",
      )}
    >
      <WebhookDocPanel />

      <div
        className={cn(
          "border border-border/30 bg-background/50 overflow-hidden divide-y divide-border/20",
          isFlare && "rounded-lg border-border/60 bg-card/50 divide-border/40",
        )}
      >
        <div
          className={cn(
            "space-y-6 p-4 sm:p-6 md:space-y-8 md:p-8",
            isFlare && "space-y-5 p-4 sm:p-5 md:p-5",
          )}
        >
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-4">
              <div
                className={cn(
                  "p-2 bg-muted/40 rounded-sm",
                  isFlare && "rounded-md",
                )}
              >
                <Globe size={16} className="text-muted-foreground" />
              </div>
              <div className="space-y-1">
                <h5 className="text-sm font-medium text-foreground">
                  {m.settings_webhook_endpoints_title()}
                </h5>
                <p className="text-sm text-muted-foreground">
                  {m.settings_webhook_endpoints_summary({
                    enabledCount,
                    totalCount: fields.length,
                  })}
                </p>
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() => append(createWebhookEndpoint())}
              className={cn(
                "h-10 px-6 rounded-none text-[10px] font-mono uppercase tracking-[0.2em]",
                isFlare &&
                  "rounded-md px-4 text-sm font-sans normal-case tracking-normal",
              )}
            >
              <Plus size={12} className="mr-3" />
              {m.settings_webhook_btn_add()}
            </Button>
          </div>

          <label
            className={cn(
              "flex items-center gap-4 border border-border/20 bg-muted/10 p-4 cursor-pointer hover:bg-muted/20 transition-colors",
              isFlare &&
                "items-start rounded-md border-border/50 bg-card/60 p-3 sm:p-4",
            )}
          >
            <Checkbox
              checked={adminWebhookEnabled}
              onCheckedChange={(checked) =>
                setValue("notification.admin.channels.webhook", checked, {
                  shouldDirty: true,
                  shouldTouch: true,
                  shouldValidate: true,
                })
              }
            />
            <div className="space-y-1 min-w-0">
              <p className="text-sm font-medium text-foreground">
                {m.settings_webhook_global_enable_label()}
              </p>
              <p className="text-sm text-muted-foreground break-all">
                {m.settings_webhook_global_enable_desc()}
              </p>
            </div>
          </label>

          {fields.length === 0 ? (
            <div
              className={cn(
                "border border-dashed border-border/40 bg-muted/5 p-10 text-center",
                isFlare && "rounded-lg border-border/50 bg-muted/10 p-6 sm:p-8",
              )}
            >
              <p
                className={cn(
                  "text-sm font-serif text-foreground",
                  isFlare && "font-sans font-medium",
                )}
              >
                {m.settings_webhook_empty_title()}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                {m.settings_webhook_empty_desc()}
              </p>
            </div>
          ) : (
            <div className={cn("space-y-8", isFlare && "space-y-4")}>
              {fields.map((field, index) => {
                const endpoint = webhookFields[index] ?? field;
                const fieldError = errors.notification?.webhooks?.[index];

                return (
                  <WebhookEndpointCard<SystemConfig>
                    key={field.id}
                    index={index}
                    endpoint={endpoint}
                    register={register}
                    visibleSecret={
                      !!visibleSecrets[
                        `${field.id}:${endpoint.type ?? "generic"}`
                      ]
                    }
                    fieldError={fieldError}
                    isTesting={isTesting}
                    testingEndpointId={testingEndpointId}
                    onTest={() => handleTestWebhook(index)}
                    onRemove={() => remove(index)}
                    onToggleEnabled={(checked) =>
                      setValue(
                        `notification.webhooks.${index}.enabled`,
                        checked,
                        {
                          shouldDirty: true,
                          shouldTouch: true,
                          shouldValidate: true,
                        },
                      )
                    }
                    onToggleSecretVisibility={() =>
                      toggleSecretVisibility(
                        `${field.id}:${endpoint.type ?? "generic"}`,
                      )
                    }
                    chats={telegramChats[endpoint.id] ?? []}
                    hasSearchedChats={endpoint.id in telegramChats}
                    isFindingChats={isFindingChats || findingChats}
                    onFindChats={() => handleFindTelegramChats(index)}
                    onSelectChat={(chatId) =>
                      setValue(
                        `notification.webhooks.${index}.chatId`,
                        chatId,
                        {
                          shouldDirty: true,
                          shouldTouch: true,
                          shouldValidate: true,
                        },
                      )
                    }
                    onToggleEvent={(eventType, checked) =>
                      toggleEvent(index, eventType, checked)
                    }
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
