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
