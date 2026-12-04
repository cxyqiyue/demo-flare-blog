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

const SHA = "a".repeat(40);
const UPSTREAM = "b".repeat(40);
const REPO = "person/demo-flare-blog";
const context = {
  env: { GITHUB_TOKEN: "read-only-test-token" },
  executionCtx: { waitUntil: vi.fn() },
} as unknown as Parameters<typeof checkForUpdate>[0];

function remote(
  options: {
    syncState?: string;
    deployState?: string;
    syncStatus?: string;
    syncConclusion?: string | null;
    deployStatus?: string;
    deployConclusion?: string | null;
    noSyncRun?: boolean;
    noDeployRun?: boolean;
    comparison?: string;
    deployedHead?: string;
    defaultBranch?: string;
    stale?: boolean;
    wrongRepository?: boolean;
    deployEvent?: string;
    runs?: Array<Record<string, unknown>>;
  } = {},
) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith(`/repos/${REPO}`))
      return Response.json({
        full_name: options.wrongRepository ? "different/repo" : REPO,
        default_branch: options.defaultBranch ?? "main",
      });
    if (url.includes("/commits/main"))
      return Response.json({
        sha: url.includes(`/repos/${REPO}/`) ? SHA : UPSTREAM,
      });
    if (url.includes("/compare/"))
      return Response.json({ status: options.comparison ?? "ahead" });
    const sync = url.includes("upstream-sync.yml");
    if (url.includes("/runs?"))
      return Response.json({
        workflow_runs: (sync ? options.noSyncRun : options.noDeployRun)
          ? []
          : sync
            ? [
                {
                  id: 100,
                  head_sha: UPSTREAM,
                  head_branch: "main",
                  event: "schedule",
                  status: options.syncStatus ?? "completed",
                  conclusion:
                    options.syncConclusion === undefined
                      ? "success"
                      : options.syncConclusion,
                  updated_at: new Date(
                    Date.now() - (options.stale ? 4 * 3600_000 : 1000),
                  ).toISOString(),
                },
              ]
            : (options.runs ?? [
                {
                  id: 200,
                  head_sha: options.deployedHead ?? SHA,
                  head_branch: "main",
                  event: options.deployEvent ?? "workflow_dispatch",
                  status: options.deployStatus ?? "completed",
                  conclusion:
                    options.deployConclusion === undefined
                      ? "success"
                      : options.deployConclusion,
                  updated_at: new Date(
                    Date.now() - (options.stale ? 4 * 3600_000 : 1000),
                  ).toISOString(),
                },
              ]),
      });
    if (url.includes("/actions/workflows/")) {
      const state =
        (sync ? options.syncState : options.deployState) ?? "active";
      return state === "missing"
        ? new Response(null, { status: 404 })
        : Response.json({ state });
    }
    throw new Error(`Unexpected test URL: ${url}`);
  });
}

describe("automatic project update evidence", () => {
  beforeEach(() => {
    vi.stubGlobal("__APP_VERSION__", "1.5.2");
    vi.stubGlobal("__BUILD_REPOSITORY__", REPO);
    vi.stubGlobal("__BUILD_SHA__", SHA);
    vi.mocked(CacheService.get).mockImplementation(
      async (_ctx, _key, _schema, fetcher) => fetcher(),
    );
    vi.mocked(CacheService.set).mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("uses authenticated commit and successful run evidence, including customized descendants", async () => {
    const fetcher = remote();
    vi.stubGlobal("fetch", fetcher);
    const result = await checkForUpdate(context, true);
    expect(result.data).toMatchObject({
      state: "current",
      comparison: "ahead",
      deployedSha: SHA,
      upstreamSha: UPSTREAM,
    });
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining(`/compare/${UPSTREAM}...${SHA}`),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer read-only-test-token",
        }),
      }),
    );
    expect(result.data?.sync.lastRun?.url).toBe(
      `https://github.com/${REPO}/actions/runs/100`,
    );
  });
  it.each([
    [{ noSyncRun: true }, "unverified"],
    [{ syncState: "missing" }, "setup_required"],
    [{ deployState: "missing" }, "setup_required"],
    [{ syncState: "disabled_inactivity" }, "disabled"],
    [{ deployState: "disabled_manually" }, "disabled"],
    [{ syncStatus: "in_progress", syncConclusion: null }, "syncing"],
    [{ syncConclusion: "failure" }, "sync_failed"],
    [{ syncConclusion: "skipped" }, "sync_failed"],
    [{ deployStatus: "queued", deployConclusion: null }, "deploying"],
    [{ deployConclusion: "failure" }, "deploy_failed"],
    [{ noDeployRun: true }, "unverified"],
    [{ deployedHead: UPSTREAM }, "unverified"],
    [{ comparison: "behind" }, "pending_sync"],
    [{ comparison: "diverged" }, "pending_sync"],
    [{ stale: true }, "delayed"],
    [{ defaultBranch: "other" }, "unsupported"],
    [{ wrongRepository: true }, "unknown"],
    [{ deployEvent: "pull_request" }, "unverified"],
    [{ syncState: "invented" }, "unknown"],
  ] as const)("does not infer success from incomplete or failed evidence %j", async (options, state) => {
    vi.stubGlobal("fetch", remote(options));
    expect((await checkForUpdate(context, true)).data?.state).toBe(state);
  });
  it("selects the most recently updated valid deployment run and ignores pull requests", async () => {
    const old = new Date(Date.now() - 60_000).toISOString();
    const current = new Date(Date.now() - 1_000).toISOString();
    const fetcher = remote({
      runs: [
        {
          id: 900,
          head_sha: SHA,
          head_branch: "main",
          event: "workflow_dispatch",
          status: "completed",
          conclusion: "failure",
          updated_at: old,
        },
        {
          id: 400,
          head_sha: SHA,
          head_branch: "main",
          event: "push",
          status: "completed",
          conclusion: "success",
          updated_at: current,
        },
        {
          id: 1000,
          head_sha: SHA,
          head_branch: "main",
          event: "pull_request",
          status: "completed",
          conclusion: "success",
          updated_at: new Date().toISOString(),
        },
      ],
    });
    vi.stubGlobal("fetch", fetcher);
    const result = await checkForUpdate(context, true);
    expect(result.data?.state).toBe("current");
    expect(result.data?.deploy.lastRun?.id).toBe(400);
  });

  it("separates the running site from a successfully deployed newer main", async () => {
    vi.stubGlobal("__BUILD_SHA__", "c".repeat(40));
    vi.stubGlobal("fetch", remote());
    expect((await checkForUpdate(context, true)).data?.state).toBe(
      "pending_deploy",
    );
  });
  it("does not confirm enabled/latest when no runtime read credential is configured", async () => {
    const fetcher = remote();
    vi.stubGlobal("fetch", fetcher);
    const publicContext = { ...context, env: {} } as typeof context;
    expect((await checkForUpdate(publicContext, true)).data?.state).toBe(
      "unverified",
    );
    expect(fetcher.mock.calls[0][0]).toContain(REPO);
  });
  it.each([
    null,
    "bad/../repository",
  ])("does not query from missing or invalid build repository %s", async (repository) => {
    vi.stubGlobal("__BUILD_REPOSITORY__", repository);
    const fetcher = remote();
    vi.stubGlobal("fetch", fetcher);
    expect((await checkForUpdate(context, true)).data?.state).toBe(
      "unconfigured",
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("does not query from missing build SHA", async () => {
    vi.stubGlobal("__BUILD_SHA__", null);
    const fetcher = remote();
    vi.stubGlobal("fetch", fetcher);
    expect((await checkForUpdate(context, true)).data?.state).toBe(
      "unconfigured",
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    401, 403, 404, 429, 503,
  ])("fails closed on GitHub API status %i", async (status) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status })),
    );
    expect((await checkForUpdate(context, true)).data?.state).toBe("unknown");
  });
  it("fails closed on network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("network failed")),
    );
    expect((await checkForUpdate(context, true)).data?.state).toBe("unknown");
  });
  it("identifies the canonical source from build provenance without querying GitHub", async () => {
    vi.stubGlobal("__BUILD_REPOSITORY__", "cxyqiyue/demo-flare-blog");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect((await checkForUpdate(context, true)).data?.state).toBe("source");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("scopes caches by repo, SHA, version and read access; forced refresh replaces only that entry", async () => {
    const cache = new Map<string, unknown>();
    vi.mocked(CacheService.get).mockImplementation(
      async (_ctx, key, _schema, fetcher) => {
        const id = JSON.stringify(key);
        if (!cache.has(id)) cache.set(id, await fetcher());
        return cache.get(id) as Awaited<ReturnType<typeof fetcher>>;
      },
    );
    const fetcher = remote();
    vi.stubGlobal("fetch", fetcher);
    await checkForUpdate(context);
    const count = fetcher.mock.calls.length;
    await checkForUpdate(context);
    expect(fetcher).toHaveBeenCalledTimes(count);
    vi.stubGlobal("__BUILD_SHA__", "c".repeat(40));
    await checkForUpdate(context);
    expect(fetcher).toHaveBeenCalledTimes(count * 2);
    await checkForUpdate(context, true);
    expect(CacheService.set).toHaveBeenLastCalledWith(
      context,
      [
        "version",
        "automatic-sync-v1",
        REPO,
        "c".repeat(40),
        "1.5.2",
        "authenticated",
      ],
      expect.any(String),
      { ttl: "10m" },
    );
    vi.stubGlobal("__BUILD_REPOSITORY__", "another/repo");
    await checkForUpdate(context);
    expect(CacheService.get).toHaveBeenLastCalledWith(
      context,
      expect.arrayContaining(["another/repo"]),
      expect.anything(),
      expect.any(Function),
      { ttl: "10m" },
    );
  });
  it("reports a cache failure as a readable error instead of success", async () => {
    vi.mocked(CacheService.get).mockRejectedValueOnce(
      new Error("cache unavailable"),
    );
    expect((await checkForUpdate(context)).error?.reason).toBe("FETCH_FAILED");
  });
});
