import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CfAlertStateTable } from "@/lib/db/schema";
import { createNodeD1 } from "../../../../tests/node-d1";

const effects = vi.hoisted(() => ({
  config: vi.fn(),
  usage: vi.fn(),
  email: vi.fn(),
  webhook: vi.fn(),
}));
vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: effects.config,
}));
vi.mock("@/features/cloudflare-usage/lib/cf-graphql", () => ({
  fetchAllUsage: effects.usage,
}));
vi.mock("@/features/email/service/email.service", () => ({
  sendEmail: effects.email,
}));
vi.mock("@/features/webhook/api/webhook.consumer", () => ({
  sendWebhookRequest: effects.webhook,
}));
vi.mock("@/lib/env/server.env", () => ({
  serverEnv: () => ({ LOCALE: "en", ADMIN_EMAIL: "admin@example.test" }),
}));

import { checkAndDispatchUsageAlerts } from "./cloudflare-usage-alerts.service";

let storage: ReturnType<typeof createNodeD1>;
let env: Env;
const executionCtx = {} as ExecutionContext;
function dispatch() {
  return checkAndDispatchUsageAlerts(env, executionCtx);
}
beforeEach(() => {
  storage = createNodeD1();
  env = { DB: storage.binding, CLOUDFLARE_ACCOUNT_ID: "account" } as Env;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
  effects.config.mockReset().mockResolvedValue({
    cloudflareAnalytics: {
      apiToken: "test-token",
      alert: {
        enabled: true,
        emailEnabled: true,
        webhookEnabled: true,
        thresholds: { workersRequestsPct: 80 },
      },
    },
    notification: {
      webhooks: [
        {
          id: "one",
          enabled: true,
          url: "https://hooks.example.test/one",
          type: "generic",
        },
        {
          id: "two",
          enabled: true,
          url: "https://hooks.example.test/two",
          type: "generic",
        },
      ],
    },
  });
  effects.usage
    .mockReset()
    .mockResolvedValue([{ service: "workers", used: 85_000 }]);
  effects.email.mockReset().mockResolvedValue({ data: { success: true } });
  effects.webhook.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  storage.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Cloudflare alert channel delivery", () => {
  it("retries Result errors and failed webhooks, but never resends accepted channels", async () => {
    effects.email.mockResolvedValueOnce({ error: { reason: "SEND_FAILED" } });
    effects.webhook.mockRejectedValueOnce(new Error("endpoint unavailable"));
    await dispatch();
    let rows = await storage.db.select().from(CfAlertStateTable);
    expect(
      rows.filter((row) => Object.keys(JSON.parse(row.stateJson).sent).length),
    ).toHaveLength(1);
    await dispatch();
    expect(effects.email).toHaveBeenCalledTimes(2);
    expect(effects.webhook).toHaveBeenCalledTimes(3);
    await dispatch();
    expect(effects.email).toHaveBeenCalledTimes(2);
    expect(effects.webhook).toHaveBeenCalledTimes(3);
    rows = await storage.db.select().from(CfAlertStateTable);
    expect(
      rows.every(
        (row) => JSON.parse(row.stateJson).sent.workers.level === "threshold",
      ),
    ).toBe(true);
    expect(effects.usage).toHaveBeenCalledWith(
      env,
      "account",
      "test-token",
      "quota",
    );
  });

  it("claims one send per channel across concurrent scheduled invocations", async () => {
    await Promise.all(Array.from({ length: 8 }, dispatch));
    expect(effects.email).toHaveBeenCalledTimes(1);
    expect(effects.webhook).toHaveBeenCalledTimes(2);
  });

  it("sends an escalation once and sends again on the next UTC day", async () => {
    await dispatch();
    effects.usage.mockResolvedValue([{ service: "workers", used: 100_000 }]);
    await dispatch();
    await dispatch();
    expect(effects.email).toHaveBeenCalledTimes(2);
    vi.setSystemTime(new Date("2026-12-04T00:00:01Z"));
    await dispatch();
    expect(effects.email).toHaveBeenCalledTimes(3);
  });

  it("does not treat legacy attempt-only state as proof of successful delivery", async () => {
    await storage.db.insert(CfAlertStateTable).values({
      day: "2026-12-03",
      stateJson: JSON.stringify({
        workers: { day: "2026-12-03", level: "exhausted" },
      }),
    });
    await dispatch();
    expect(effects.email).toHaveBeenCalledTimes(1);
  });

  it("recovers an expired lease after a crashed delivery", async () => {
    await dispatch();
    const [row] = await storage.db.select().from(CfAlertStateTable);
    await storage.db.update(CfAlertStateTable).set({
      stateJson: JSON.stringify({
        version: 2,
        sent: {},
        lease: { token: "crashed", expiresAt: Date.now() - 1 },
      }),
    });
    expect(row).toBeDefined();
    await dispatch();
    expect(effects.email).toHaveBeenCalledTimes(2);
    expect(effects.webhook).toHaveBeenCalledTimes(4);
  });
});
