import { m } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";
import { CLOUDFLARE_WEBHOOK_NOT_CONFIGURED } from "./cloudflare-usage.errors";
import type { CfService } from "./cloudflare-usage.schema";

const SERVICE_MESSAGES = {
  workers: {
    label: m.cloudflare_service_workers_label,
    description: m.cloudflare_service_workers_desc,
  },
  d1: {
    label: m.cloudflare_service_d1_label,
    description: m.cloudflare_service_d1_desc,
  },
  r2: {
    label: m.cloudflare_service_r2_label,
    description: m.cloudflare_service_r2_desc,
  },
  kv: {
    label: m.cloudflare_service_kv_label,
    description: m.cloudflare_service_kv_desc,
  },
  kvWrites: {
    label: m.cloudflare_service_kv_writes_label,
    description: m.cloudflare_service_kv_writes_desc,
  },
  kvStorage: {
    label: m.cloudflare_service_kv_storage_label,
    description: m.cloudflare_service_kv_storage_desc,
  },
  queues: {
    label: m.cloudflare_service_queues_label,
    description: m.cloudflare_service_queues_desc,
  },
  workflows: {
    label: m.cloudflare_service_workflows_label,
    description: m.cloudflare_service_workflows_desc,
  },
  workersAi: {
    label: m.cloudflare_service_workers_ai_label,
    description: m.cloudflare_service_workers_ai_desc,
  },
  durableObjects: {
    label: m.cloudflare_service_durable_objects_label,
    description: m.cloudflare_service_durable_objects_desc,
  },
} satisfies Record<
  CfService,
  { label: () => string; description: () => string }
>;

function getServiceMessages(service: string) {
  return Object.hasOwn(SERVICE_MESSAGES, service)
    ? SERVICE_MESSAGES[service as CfService]
    : undefined;
}

export function getCloudflareServiceLabel(service: string, fallback = service) {
  return getServiceMessages(service)?.label() ?? fallback;
}

export function getCloudflareServiceDescription(service: string) {
  return getServiceMessages(service)?.description() ?? "";
}

export function formatCloudflareUpdatedAt(timestamp?: string | number) {
  if (timestamp === undefined) return m.cloudflare_usage_unknown_time();
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? m.cloudflare_usage_unknown_time()
    : date.toLocaleString(getLocale());
}

export function getCloudflareWebhookTestError(error?: string) {
  return error === CLOUDFLARE_WEBHOOK_NOT_CONFIGURED
    ? m.settings_cloudflare_alert_webhook_required()
    : error;
}
