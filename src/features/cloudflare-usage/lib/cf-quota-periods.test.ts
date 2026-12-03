import { afterEach, describe, expect, it, vi } from "vitest";
import { CF_FREE_TIER_LIMITS } from "../cloudflare-usage.schema";

vi.mock("@/lib/env/server.env", () => ({
  isNotInProduction: () => false,
  serverEnv: () => ({ ENVIRONMENT: "production" }),
}));

import { mapUsageToServices } from "../service/cloudflare-usage.service";
import { fetchAllUsage, getDateRange } from "./cf-graphql";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("quota measurement periods", () => {
  it("uses UTC day, calendar month and a recent stock lookback without accumulating stock", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T12:34:56Z"));
    const requests: Array<{
      query: string;
      variables: { start: string; end: string };
    }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, options) => {
        const payload = JSON.parse(String(options.body));
        requests.push(payload);
        return Response.json({
          data: {
            viewer: {
              accounts: [
                {
                  workersInvocationsAdaptive: [
                    { sum: { requests: 10 } },
                    { sum: { requests: 20 } },
                  ],
                  r2StorageAdaptiveGroups: [
                    {
                      dimensions: { datetime: "2026-12-02T00:00:00Z" },
                      max: { payloadSize: 100 },
                    },
                    {
                      dimensions: { datetime: "2026-12-03T00:00:00Z" },
                      max: { payloadSize: 40 },
                    },
                  ],
                  kvStorageAdaptiveGroups: [
                    {
                      dimensions: { date: "2026-12-02" },
                      max: { byteCount: 100 },
                    },
                    {
                      dimensions: { date: "2026-12-03" },
                      max: { byteCount: 30 },
                    },
                  ],
                },
              ],
            },
          },
        });
      }),
    );
    const results = await fetchAllUsage({} as Env, "account", "token", "quota");
    const workers = results.find((row) => row.service === "workers");
    expect(workers).toMatchObject({
      used: 30,
      measurementPeriod: "day",
      measuredFrom: "2026-12-03T00:00:00Z",
      measuredThrough: "2026-12-03T12:34:56.000Z",
    });
    expect(results.find((row) => row.service === "r2")).toMatchObject({
      used: 40,
      measurementPeriod: "current-stock",
    });
    expect(results.find((row) => row.service === "kvStorage")?.used).toBe(30);
    expect(
      requests.find((row) => row.query.includes("query QueuesMessages"))
        ?.variables,
    ).toEqual({
      accountTag: "account",
      start: "2026-12-03T00:00:00Z",
      end: "2026-12-03T12:34:56.000Z",
    });
    expect(
      requests.find((row) => row.query.includes("query KvStorage"))?.variables
        .start,
    ).toBe("2026-11-27");
    expect(getDateRange("month").start).toBe("2026-12-01");
    expect(getDateRange("month", new Date("2027-01-01T00:00:00Z")).start).toBe(
      "2027-01-01",
    );
    expect(
      mapUsageToServices(results).find((row) => row.service === "workers"),
    ).toMatchObject({ measurementPeriod: "day", used: 30, limit: 100_000 });
  });

  it("matches the documented current free-plan allowances and metric units", () => {
    expect(CF_FREE_TIER_LIMITS.queues).toMatchObject({
      limit: 10_000,
      unit: "operations/day",
      period: "day",
    });
    expect(CF_FREE_TIER_LIMITS.workflows).toMatchObject({
      limit: 100_000,
      period: "day",
    });
    expect(CF_FREE_TIER_LIMITS.durableObjects).toMatchObject({
      limit: 100_000,
      period: "day",
    });
    expect(CF_FREE_TIER_LIMITS.r2.period).toBe("current-stock");
    expect(CF_FREE_TIER_LIMITS.kvStorage.period).toBe("current-stock");
  });
});
