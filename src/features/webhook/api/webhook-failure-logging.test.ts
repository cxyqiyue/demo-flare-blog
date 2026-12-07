import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkAndDispatchUsageAlerts } from "@/features/cloudflare-usage/service/cloudflare-usage-alerts.service";
import {
  DEFAULT_CONFIG,
  type SystemConfig,
} from "@/features/config/config.schema";
import * as ConfigRepo from "@/features/config/data/config.data";
import * as ConfigService from "@/features/config/service/config.service";
import { CfAlertStateTable } from "@/lib/db/schema";
import { handleQueueBatch } from "@/lib/queue/queue.handler";
import type { WebhookMessage } from "@/lib/queue/queue.schema";
import { createNodeD1 } from "../../../../tests/node-d1";

const effects = vi.hoisted(() => ({ usage: vi.fn(), email: vi.fn() }));
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/features/cloudflare-usage/lib/cf-graphql", () => ({
  fetchAllUsage: effects.usage,
}));
vi.mock("@/features/email/service/email.service", () => ({
  sendEmail: effects.email,
}));
vi.mock("@/features/email/api/email.consumer", () => ({
  handleEmailMessage: vi.fn(),
}));
vi.mock("@/features/pageview/api/pageview.consumer", () => ({
  handlePageviewMessages: vi.fn(),
}));
vi.mock("@/features/posts/api/post-auto-snapshot.consumer", () => ({
  handlePostAutoSnapshotMessage: vi.fn(),
}));

let storage: ReturnType<typeof createNodeD1>;
let env: Env;
let config: SystemConfig;
const token = "SECRET_URL_TOKEN";
const signingSecret = "SECRET_SIGNING_KEY";
const chatId = "SECRET_CHAT_ID";
const reflected = `${token} ${signingSecret} ${chatId}`;
const fetcher = vi.fn<typeof fetch>();
const endpoint = {
  id: "endpoint",
  name: "Fixture",
  type: "telegram" as const,
  enabled: true,
  url: "",
  botToken: token,
  chatId,
  secret: signingSecret,
  events: ["friend_link.submitted" as const],
};
const webhook: WebhookMessage = {
  type: "WEBHOOK",
  data: {
    endpointId: endpoint.id,
    type: endpoint.type,
    url: endpoint.url,
    botToken: token,
    chatId,
    secret: signingSecret,
    event: {
      type: "friend_link.submitted",
      data: {
        to: "root@example.com",
        siteName: "Fixture site",
        siteUrl: "https://example.test",
        description: "Fixture",
        submitterName: "Fixture",
        reviewUrl: "https://example.com/admin/friend-links",
      },
    },
  },
};

beforeEach(async () => {
  storage = createNodeD1();
  env = {
    DB: storage.binding,
    CLOUDFLARE_ACCOUNT_ID: "fixture-account",
    DOMAIN: "example.com",
    LOCALE: "en",
    ENVIRONMENT: "dev",
    BETTER_AUTH_SECRET: "test-secret-test-secret",
    BETTER_AUTH_URL: "https://example.com",
    ADMIN_EMAIL: "root@example.com",
    GITHUB_CLIENT_ID: "test",
    GITHUB_CLIENT_SECRET: "test",
  } as unknown as Env;
  config = {
    ...DEFAULT_CONFIG,
    notification: { ...DEFAULT_CONFIG.notification, webhooks: [endpoint] },
    cloudflareAnalytics: {
      ...DEFAULT_CONFIG.cloudflareAnalytics,
      enabled: true,
      apiToken: "fixture-analytics-token",
      alert: {
        ...DEFAULT_CONFIG.cloudflareAnalytics?.alert,
        enabled: true,
        emailEnabled: false,
        webhookEnabled: true,
        thresholds: {
          ...DEFAULT_CONFIG.cloudflareAnalytics?.alert?.thresholds,
          workersRequestsPct: 80,
        },
      },
    },
  };
  await ConfigRepo.upsertSystemConfig(storage.db, config);
  vi.spyOn(ConfigService, "getSystemConfig").mockResolvedValue(config);
  effects.usage
    .mockReset()
    .mockResolvedValue([{ service: "workers", used: 85_000 }]);
  effects.email.mockReset().mockResolvedValue({ data: { success: true } });
  fetcher.mockReset();
  vi.stubGlobal("fetch", fetcher);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fail(kind: string) {
  if (kind === "transport")
    fetcher.mockRejectedValue(
      new Error(
        `Fetch failed https://api.telegram.org/bot${reflected}/sendMessage`,
      ),
    );
  else
    fetcher.mockImplementation(
      async () =>
        new Response(
          kind === "provider"
            ? JSON.stringify({
                ok: false,
                error_code: 400,
                description: reflected,
              })
            : reflected,
          { status: kind === "provider" ? 200 : 503, statusText: reflected },
        ),
    );
}
function expectSafeLog(reason: string) {
  const logs = JSON.stringify(vi.mocked(console.error).mock.calls);
  expect(logs).toContain(reason);
  for (const secret of [token, signingSecret, chatId])
    expect(logs).not.toContain(secret);
}

describe("webhook failure logging boundaries", () => {
  it.each([
    { kind: "http", reason: "HTTP_ERROR (status=503)" },
    { kind: "provider", reason: "PROVIDER_REJECTED (status=200, code=400)" },
    { kind: "transport", reason: "Webhook transport failed" },
  ])("retries queue delivery with safe $kind diagnostics", async ({
    kind,
    reason,
  }) => {
    fail(kind);
    const message = {
      id: "queued-webhook",
      attempts: 1,
      body: webhook,
      ack: vi.fn(),
      retry: vi.fn(),
    };
    await handleQueueBatch(
      { messages: [message] } as unknown as MessageBatch,
      env,
      {} as ExecutionContext,
    );
    expect(fetcher).toHaveBeenCalledOnce();
    expect(message.retry).toHaveBeenCalledOnce();
    expect(message.ack).not.toHaveBeenCalled();
    expectSafeLog(reason);
  });

  it.each([
    { kind: "http", reason: "HTTP_ERROR (status=503)" },
    { kind: "provider", reason: "PROVIDER_REJECTED (status=200, code=400)" },
    { kind: "transport", reason: "Webhook transport failed" },
  ])("keeps direct usage-alert $kind diagnostics safe and retryable", async ({
    kind,
    reason,
  }) => {
    fail(kind);
    await checkAndDispatchUsageAlerts(env, {} as ExecutionContext);
    expect(fetcher).toHaveBeenCalledOnce();
    expectSafeLog(reason);
    const [failed] = await storage.db.select().from(CfAlertStateTable);
    expect(JSON.parse(failed.stateJson).sent).toEqual({});
    fetcher.mockResolvedValue(new Response(null, { status: 200 }));
    await checkAndDispatchUsageAlerts(env, {} as ExecutionContext);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const [sent] = await storage.db.select().from(CfAlertStateTable);
    expect(JSON.parse(sent.stateJson).sent.workers.level).toBe("threshold");
  });
});
