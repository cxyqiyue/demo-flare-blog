import { beforeEach, describe, expect, it, vi } from "vitest";
import { CLOUDFLARE_WEBHOOK_NOT_CONFIGURED } from "../cloudflare-usage.errors";

const mocks = vi.hoisted(() => ({
  getSystemConfig: vi.fn(),
  sendWebhookRequest: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler: (handler: unknown) => handler,
    };
    return builder;
  },
}));
vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: mocks.getSystemConfig,
}));
vi.mock("@/features/webhook/api/webhook.consumer", () => ({
  sendWebhookRequest: mocks.sendWebhookRequest,
}));
vi.mock("@/features/webhook/webhook.helpers", () => ({
  createNotificationExampleEvent: vi.fn(),
  getWebhookExampleLabel: vi.fn(),
}));
vi.mock("@/features/notification/notification.schema", () => ({
  NOTIFICATION_EVENT: {
    COMMENT_ADMIN_ROOT_CREATED: "comment.admin.root_created",
  },
}));
vi.mock("@/features/cloudflare-usage/cloudflare-usage.schema", () => ({
  TestCloudflareConnectionInputSchema: {},
}));
vi.mock("@/features/cloudflare-usage/lib/cf-graphql", () => ({
  testCloudflareConnection: vi.fn(),
}));
vi.mock("@/features/cloudflare-usage/service/cloudflare-usage.service", () => ({
  getCloudflareAlertStatus: vi.fn(),
  getCloudflareUsage: vi.fn(),
  refreshCloudflareUsage: vi.fn(),
}));
vi.mock("@/features/email/service/email.service", () => ({
  sendEmail: vi.fn(),
}));
vi.mock("@/lib/env/server.env", () => ({
  serverEnv: () => ({ ADMIN_EMAIL: "admin@example.com", LOCALE: "en" }),
}));
vi.mock("@/lib/middlewares", () => ({
  adminMiddleware: {},
  superAdminMiddleware: {},
}));

import { testCloudflareAlertWebhookFn } from "./cloudflare-usage.api";

type WebhookHandler = (args: {
  context: { env: Record<string, never> };
}) => Promise<{ success: boolean; error?: string }>;

const testWebhook = testCloudflareAlertWebhookFn as unknown as WebhookHandler;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Cloudflare alert Webhook test API", () => {
  it("returns a stable code when no saved Webhook endpoint is enabled", async () => {
    const context = { env: {} };
    mocks.getSystemConfig.mockResolvedValue({
      notification: { webhooks: [{ enabled: false }] },
    });

    await expect(testWebhook({ context })).resolves.toEqual({
      success: false,
      error: CLOUDFLARE_WEBHOOK_NOT_CONFIGURED,
    });
    expect(mocks.sendWebhookRequest).not.toHaveBeenCalled();
  });
});
