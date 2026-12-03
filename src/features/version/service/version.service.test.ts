import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/cache/cache.service", () => ({
  get: vi.fn(),
  set: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/env/server.env", () => ({
  serverEnv: (env: { GITHUB_TOKEN?: string }) => ({
    GITHUB_TOKEN: env.GITHUB_TOKEN,
  }),
}));

import * as CacheService from "@/features/cache/cache.service";
import { checkForUpdate } from "./version.service";

describe("checkForUpdate remote response handling", () => {
  const context = {
    env: {},
    executionCtx: { waitUntil: vi.fn() },
  } as unknown as Parameters<typeof checkForUpdate>[0];

  beforeEach(() => {
    vi.stubGlobal("__APP_VERSION__", "1.2.3");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("scopes cached comparisons and forced refreshes to the running build", async () => {
    const cache = new Map<string, unknown>();
    vi.mocked(CacheService.get).mockImplementation(
      async (_context, key, _schema, fetcher) => {
        const id = JSON.stringify(key);
        if (!cache.has(id)) cache.set(id, await fetcher());
        return cache.get(id) as Awaited<ReturnType<typeof fetcher>>;
      },
    );
    vi.mocked(CacheService.set).mockClear();
    vi.mocked(CacheService.set).mockImplementation(
      async (_context, key, value) => {
        cache.set(JSON.stringify(key), JSON.parse(String(value)));
      },
    );
    const remote = vi.fn(async () =>
      Response.json({
        tag_name: "v1.2.4",
        html_url: "https://github.com/example/releases/v1.2.4",
      }),
    );
    vi.stubGlobal("fetch", remote);
    expect((await checkForUpdate(context)).data).toMatchObject({
      currentVersion: "1.2.3",
      hasUpdate: true,
    });
    vi.stubGlobal("__APP_VERSION__", "1.2.4");
    expect((await checkForUpdate(context)).data).toMatchObject({
      currentVersion: "1.2.4",
      hasUpdate: false,
    });
    await checkForUpdate(context, true);
    expect(CacheService.set).toHaveBeenLastCalledWith(
      context,
      ["version", "update-check", "1.2.4"],
      expect.any(String),
      { ttl: "1h" },
    );
    expect(remote).toHaveBeenCalledTimes(3);
  });

  it("fails closed when the tags fallback returns a non-404 error", async () => {
    const fetchStub = vi.fn();
    fetchStub
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(new Response("rate limited", { status: 503 }));
    vi.stubGlobal("fetch", fetchStub);
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await checkForUpdate(context, true);

    expect(result.error?.reason).toBe("FETCH_FAILED");
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });

  it("treats a missing release and missing tag as no available update", async () => {
    const fetchStub = vi.fn();
    fetchStub
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(new Response("", { status: 404 }));
    vi.stubGlobal("fetch", fetchStub);

    const result = await checkForUpdate(context, true);

    expect(result.data).toMatchObject({
      currentVersion: "1.2.3",
      latestVersion: "1.2.3",
      hasUpdate: false,
    });
  });
});
