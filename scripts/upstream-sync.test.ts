import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CANONICAL_REPOSITORY,
  CANONICAL_URL,
  createGitRunner,
  type GitRunner,
  MERGE_MESSAGE,
  runUpstreamSync,
  type SyncDependencies,
  type SyncOptions,
  validateRepository,
} from "./upstream-sync";

const REPOSITORY = "test-fork/demo-flare-blog";
const WORKFLOW_ID = 41;
const temporaryRoots: string[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const root of temporaryRoots.splice(0)) {
    // These are exact roots returned by mkdtempSync, never computed repo paths.
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

function gitAt(cwd: string, args: string[]): string {
  const result = spawnSync("git", ["-c", "core.autocrlf=false", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    timeout: 15_000,
  });
  if (result.status !== 0) {
    throw new Error(`Fixture git ${args[0]} failed: ${result.stderr}`);
  }
  return result.stdout.trim();
}

function commit(cwd: string, file: string, content: string): string {
  const path = join(cwd, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  gitAt(cwd, ["add", "--", file]);
  gitAt(cwd, [
    "-c",
    "user.name=Sync Tests",
    "-c",
    "user.email=sync@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-m",
    `Change ${file}`,
  ]);
  return gitAt(cwd, ["rev-parse", "HEAD"]);
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "upstream-sync-"));
  temporaryRoots.push(root);
  const upstream = join(root, "upstream.git");
  const origin = join(root, "fork.git");
  const author = join(root, "author");
  const checkout = join(root, "checkout");
  gitAt(root, ["init", "--bare", "--initial-branch=main", upstream]);
  gitAt(root, ["clone", upstream, author]);
  const baseSha = commit(author, "shared.txt", "base\n");
  gitAt(author, ["push", "origin", "HEAD:main"]);
  gitAt(root, ["clone", "--bare", upstream, origin]);
  gitAt(root, ["clone", origin, checkout]);
  const realGit = createGitRunner(checkout);
  const commands: string[][] = [];
  const git: GitRunner = (args) => {
    commands.push([...args]);
    // Only the test transport maps the canonical URL onto a local bare remote.
    // Production has no CLI/environment input that can select another source.
    if (args[0] === "remote" && args[1] === "get-url") {
      return {
        status: 0,
        stdout: `https://github.com/${REPOSITORY}.git\n`,
        stderr: "",
      };
    }
    return realGit([
      "-c",
      "core.autocrlf=false",
      ...args.map((arg) => (arg === CANONICAL_URL ? upstream : arg)),
    ]);
  };
  const head = () =>
    gitAt(root, ["--git-dir", origin, "rev-parse", "refs/heads/main"]);
  return {
    root,
    upstream,
    origin,
    author,
    checkout,
    baseSha,
    git,
    commands,
    head,
    upstreamCommit(file = "upstream.txt", content = "new upstream\n") {
      const sha = commit(author, file, content);
      gitAt(author, ["push", "origin", "HEAD:main"]);
      return sha;
    },
    forkCommit(file = "custom.txt", content = "fork customization\n") {
      const sha = commit(checkout, file, content);
      gitAt(checkout, ["push", "origin", "HEAD:main"]);
      return sha;
    },
  };
}

type Fixture = ReturnType<typeof fixture>;
type TestTarget = Pick<
  Fixture,
  "git" | "head" | "commands" | "baseSha" | "checkout"
>;
type Run = Record<string, unknown>;

// API status matrices do not need dozens of Windows Git processes. The real
// bare-remote tests above cover the filesystem/history/push behavior separately.
function apiFixture(): TestTarget {
  const baseSha = "b".repeat(40);
  const commands: string[][] = [];
  const git: GitRunner = (args) => {
    commands.push([...args]);
    const result = { status: 0, stdout: "", stderr: "" };
    if (args[0] === "remote") {
      return { ...result, stdout: `https://github.com/${REPOSITORY}.git` };
    }
    if (args.includes("MERGE_HEAD")) return { ...result, status: 1 };
    if (args[0] === "rev-parse") return { ...result, stdout: baseSha };
    if (["status", "fetch", "switch", "merge-base"].includes(args[0]))
      return result;
    throw new Error(`Unexpected mocked git command ${args.join(" ")}`);
  };
  return { baseSha, commands, git, head: () => baseSha, checkout: "." };
}

function deployment(sha: string, override: Run = {}): Run {
  return {
    id: 101,
    workflow_id: WORKFLOW_ID,
    head_sha: sha,
    head_branch: "main",
    path: ".github/workflows/deploy.yml",
    event: "workflow_dispatch",
    repository: { full_name: REPOSITORY },
    head_repository: { full_name: REPOSITORY },
    status: "completed",
    conclusion: "success",
    ...override,
  };
}

type ApiOptions = {
  defaultBranch?: string;
  runs?: Run[] | (() => Run[]);
  dispatchStatus?: number;
  runsStatus?: number;
  runsBody?: unknown;
  metadata?: unknown;
  workflow?: unknown;
  refSha?: (requestNumber: number) => string;
};

function apiFor(f: Pick<TestTarget, "head">, options: ApiOptions = {}) {
  const dispatchJson = vi.fn(async () => {
    throw new Error("Do not parse dispatch bodies");
  });
  let refRequests = 0;
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    const prefix = `/repos/${REPOSITORY}`;
    expect(url.origin).toBe("https://api.github.com");
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer workflow-token",
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.cache).toBe("no-store");
    if (url.pathname === prefix) {
      return Response.json(
        options.metadata ?? {
          full_name: REPOSITORY,
          default_branch: options.defaultBranch ?? "main",
        },
      );
    }
    if (url.pathname === `${prefix}/actions/workflows/deploy.yml`) {
      return Response.json(
        options.workflow ?? {
          id: WORKFLOW_ID,
          path: ".github/workflows/deploy.yml",
          state: "active",
        },
      );
    }
    if (url.pathname === `${prefix}/git/ref/heads/main`) {
      refRequests++;
      return Response.json({
        ref: "refs/heads/main",
        object: {
          type: "commit",
          sha: options.refSha?.(refRequests) ?? f.head(),
        },
      });
    }
    if (url.pathname === `${prefix}/actions/workflows/deploy.yml/runs`) {
      expect(url.searchParams.get("head_sha")).toBe(f.head());
      expect(url.searchParams.get("branch")).toBe("main");
      expect(url.searchParams.get("exclude_pull_requests")).toBe("true");
      const runs =
        typeof options.runs === "function"
          ? options.runs()
          : (options.runs ?? []);
      const page = Number(url.searchParams.get("page"));
      return Response.json(
        options.runsBody ?? {
          total_count: runs.length,
          workflow_runs: runs.slice((page - 1) * 100, page * 100),
        },
        { status: options.runsStatus ?? 200 },
      );
    }
    if (url.pathname === `${prefix}/actions/workflows/deploy.yml/dispatches`) {
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({ ref: "main" });
      const response = new Response(null, {
        status: options.dispatchStatus ?? 204,
      });
      response.json = dispatchJson;
      return response;
    }
    throw new Error(`Unhandled API path ${url.pathname}`);
  });
  const dispatches = () =>
    fetchImpl.mock.calls.filter(([url]) => String(url).endsWith("/dispatches"));
  return { fetchImpl, dispatches, dispatchJson };
}

function sync(
  f: TestTarget,
  api: ReturnType<typeof apiFor>,
  options: Partial<SyncOptions> = {},
  deps: SyncDependencies = {},
) {
  return runUpstreamSync(
    {
      repository: REPOSITORY,
      credentialConfigured: true,
      ghToken: "workflow-token",
      cwd: f.checkout,
      ...options,
    },
    { git: f.git, fetchImpl: api.fetchImpl, ...deps },
  );
}

describe(
  "upstream sync with actual temporary Git remotes",
  { timeout: 60_000 },
  () => {
    it("does not dispatch when unchanged main has an exact successful deployment", async () => {
      const f = fixture();
      const api = apiFor(f, { runs: [deployment(f.baseSha)] });
      await expect(sync(f, api)).resolves.toMatchObject({
        sync: "already-synced",
        deployment: "already-successful",
        sha: f.baseSha,
      });
      expect(api.dispatches()).toHaveLength(0);
      expect(f.commands.some((args) => args[0] === "push")).toBe(false);
      expect(f.commands).toContainEqual([
        "fetch",
        "--no-tags",
        "--no-recurse-submodules",
        CANONICAL_URL,
        "refs/heads/main:refs/remotes/upstream-sync/main",
      ]);
    });

    it("preserves a custom descendant without manufacturing a merge", async () => {
      const f = fixture();
      const custom = f.forkCommit();
      const api = apiFor(f, { runs: [deployment(custom)] });
      const result = await sync(f, api);
      expect(result.sync).toBe("already-synced");
      expect(f.head()).toBe(custom);
      expect(readFileSync(join(f.checkout, "custom.txt"), "utf8")).toBe(
        "fork customization\n",
      );
      expect(
        f.commands.some(
          (args) => args.includes("merge") && args.includes("--no-ff"),
        ),
      ).toBe(false);
    });

    it("merges upstream updates with --no-ff and skip-ci even when fast-forward is possible", async () => {
      const f = fixture();
      const upstream = f.upstreamCommit();
      const api = apiFor(f);
      const result = await sync(f, api);
      expect(result).toMatchObject({
        sync: "merged",
        deployment: "dispatched",
        sha: f.head(),
      });
      expect(gitAt(f.checkout, ["show", "-s", "--format=%s", "HEAD"])).toBe(
        MERGE_MESSAGE,
      );
      expect(
        gitAt(f.checkout, ["show", "-s", "--format=%P", "HEAD"]).split(" "),
      ).toEqual([f.baseSha, upstream]);
      expect(api.dispatches()).toHaveLength(1);
      expect(f.commands).toContainEqual([
        "push",
        "origin",
        "HEAD:refs/heads/main",
      ]);
    });

    it("merges diverged upstream while preserving fork commits", async () => {
      const f = fixture();
      const custom = f.forkCommit();
      const upstream = f.upstreamCommit();
      const api = apiFor(f);
      await sync(f, api);
      expect(
        gitAt(f.checkout, ["show", "-s", "--format=%P", "HEAD"]).split(" "),
      ).toEqual([custom, upstream]);
      expect(readFileSync(join(f.checkout, "custom.txt"), "utf8")).toBe(
        "fork customization\n",
      );
      expect(readFileSync(join(f.checkout, "upstream.txt"), "utf8")).toBe(
        "new upstream\n",
      );
    });

    it("bases sync on refreshed remote main instead of a stale checkout", async () => {
      const f = fixture();
      const contributor = join(f.root, "contributor");
      gitAt(f.root, ["clone", f.origin, contributor]);
      const custom = commit(
        contributor,
        "remote-custom.txt",
        "remote custom\n",
      );
      gitAt(contributor, ["push", "origin", "HEAD:main"]);
      f.upstreamCommit();
      await sync(f, apiFor(f));
      expect(gitAt(f.checkout, ["rev-parse", "HEAD^1"])).toBe(custom);
      expect(readFileSync(join(f.checkout, "remote-custom.txt"), "utf8")).toBe(
        "remote custom\n",
      );
    });

    it("aborts a conflict locally and leaves remote main unchanged with a recovery summary", async () => {
      const f = fixture();
      const custom = f.forkCommit("shared.txt", "fork version\n");
      f.upstreamCommit("shared.txt", "upstream version\n");
      const summaryPath = join(f.root, "summary.md");
      const api = apiFor(f);
      await expect(sync(f, api, { summaryPath })).rejects.toThrow(
        "local merge was aborted",
      );
      expect(f.head()).toBe(custom);
      expect(existsSync(join(f.checkout, ".git", "MERGE_HEAD"))).toBe(false);
      expect(gitAt(f.checkout, ["status", "--porcelain"])).toBe("");
      expect(api.dispatches()).toHaveLength(0);
      expect(readFileSync(summaryPath, "utf8")).toContain(
        "Resolve the upstream conflicts",
      );
    });

    it("includes upstream workflow file updates in the ordinary merge", async () => {
      const f = fixture();
      const contents = "name: updated deploy\non: workflow_dispatch\n";
      f.upstreamCommit(".github/workflows/deploy.yml", contents);
      await sync(f, apiFor(f));
      expect(
        gitAt(f.root, [
          "--git-dir",
          f.origin,
          "show",
          "main:.github/workflows/deploy.yml",
        ]),
      ).toBe(contents.trim());
    });

    it("does not retry or dispatch after a branch-protection push rejection", async () => {
      const f = fixture();
      f.upstreamCommit();
      const api = apiFor(f);
      const rejected: GitRunner = (args) =>
        args[0] === "push"
          ? {
              status: 1,
              stdout: "",
              stderr: "GH006: Protected branch update failed",
            }
          : f.git(args);
      await expect(sync(f, api, {}, { git: rejected })).rejects.toThrow(
        "branch protection/rulesets",
      );
      expect(f.head()).toBe(f.baseSha);
      expect(api.dispatches()).toHaveLength(0);
      expect(
        f.commands.some(
          (args) => args.includes("--force") || args[0] === "reset",
        ),
      ).toBe(false);
    });

    it("normal push preserves a competing main update and refuses the race", async () => {
      const f = fixture();
      f.upstreamCommit();
      const contributor = join(f.root, "racer");
      gitAt(f.root, ["clone", f.origin, contributor]);
      const racingSha = commit(contributor, "race.txt", "concurrent edit\n");
      const git: GitRunner = (args) => {
        if (args[0] === "push")
          gitAt(contributor, ["push", "origin", "HEAD:main"]);
        return f.git(args);
      };
      const api = apiFor(f);
      await expect(sync(f, api, {}, { git })).rejects.toThrow(
        "concurrent main update is preserved",
      );
      expect(f.head()).toBe(racingSha);
      expect(api.dispatches()).toHaveLength(0);
      expect(f.commands.filter((args) => args[0] === "push")).toHaveLength(1);
    });

    it("recovers dispatch failure on the next already-synced run after a successful push", async () => {
      const f = fixture();
      f.upstreamCommit();
      const summaryPath = join(f.root, "summary.md");
      await expect(
        sync(f, apiFor(f, { dispatchStatus: 403 }), { summaryPath }),
      ).rejects.toThrow("HTTP 403");
      const pushedSha = f.head();
      expect(pushedSha).not.toBe(f.baseSha);
      expect(readFileSync(summaryPath, "utf8")).toContain(
        `The sync push succeeded at \`${pushedSha}\``,
      );
      const api = apiFor(f);
      await expect(sync(f, api)).resolves.toMatchObject({
        sha: pushedSha,
        sync: "already-synced",
        deployment: "dispatched",
      });
      expect(api.dispatches()).toHaveLength(1);
      expect(f.commands.filter((args) => args[0] === "push")).toHaveLength(1);
    });
  },
);

describe("deployment evidence and dispatch recovery", () => {
  it.each([
    "main",
    "refs/heads/main",
  ])("accepts GitHub's ref-qualified workflow path @%s", async (ref) => {
    const f = apiFixture();
    const api = apiFor(f, {
      runs: [
        deployment(f.baseSha, { path: `.github/workflows/deploy.yml@${ref}` }),
      ],
    });
    expect((await sync(f, api)).deployment).toBe("already-successful");
    expect(api.dispatches()).toHaveLength(0);
  });
  it.each([
    "failure",
    "cancelled",
    "timed_out",
    "action_required",
    "neutral",
    "skipped",
  ])("retries a completed %s deployment for exact main HEAD", async (conclusion) => {
    const f = apiFixture();
    const api = apiFor(f, { runs: [deployment(f.baseSha, { conclusion })] });
    expect((await sync(f, api)).deployment).toBe("dispatched");
    expect(api.dispatches()).toHaveLength(1);
  });

  it.each([
    "in_progress",
    "queued",
    "waiting",
    "pending",
    "requested",
  ])("skips a duplicate for an exact %s deployment", async (status) => {
    const f = apiFixture();
    const api = apiFor(f, {
      runs: [deployment(f.baseSha, { status, conclusion: null })],
    });
    expect((await sync(f, api)).deployment).toBe("already-running");
    expect(api.dispatches()).toHaveLength(0);
  });

  it.each([
    { head_sha: "a".repeat(40) },
    { head_branch: "develop" },
    { workflow_id: WORKFLOW_ID + 1 },
    { path: ".github/workflows/other.yml" },
    { event: "pull_request" },
    { repository: { full_name: "another/repo" } },
    { head_repository: { full_name: CANONICAL_REPOSITORY } },
    { id: undefined, head_sha: undefined },
  ])("does not use mismatching run evidence %j", async (override) => {
    const f = apiFixture();
    const api = apiFor(f, { runs: [deployment(f.baseSha, override)] });
    expect((await sync(f, api)).deployment).toBe("dispatched");
    expect(api.dispatches()).toHaveLength(1);
  });

  it("finds success beyond the first page of failed runs", async () => {
    const f = apiFixture();
    const runs = Array.from({ length: 100 }, (_, i) =>
      deployment(f.baseSha, { id: i + 1, conclusion: "failure" }),
    );
    runs.push(deployment(f.baseSha, { id: 201 }));
    const api = apiFor(f, { runs });
    expect((await sync(f, api)).deployment).toBe("already-successful");
    expect(api.dispatches()).toHaveLength(0);
    expect(
      api.fetchImpl.mock.calls.filter(([url]) =>
        String(url).includes("/runs?"),
      ),
    ).toHaveLength(2);
  });

  it.each([
    200, 201, 202, 204, 299,
  ])("accepts HTTP %i dispatch without trying to parse JSON", async (dispatchStatus) => {
    const f = apiFixture();
    const api = apiFor(f, { dispatchStatus });
    expect((await sync(f, api)).deployment).toBe("dispatched");
    expect(api.dispatchJson).not.toHaveBeenCalled();
  });

  it("fails on run-list API failure instead of claiming latest", async () => {
    const f = apiFixture();
    const api = apiFor(f, { runsStatus: 503 });
    await expect(sync(f, api)).rejects.toThrow("HTTP 503");
    expect(api.dispatches()).toHaveLength(0);
  });

  it.each([
    { workflow_runs: [] },
    { total_count: 1, workflow_runs: [] },
    { total_count: 0, workflow_runs: [deployment("a".repeat(40))] },
    { total_count: 1001, workflow_runs: [] },
  ])("fails closed on malformed or incomplete run pages %j", async (runsBody) => {
    const f = apiFixture();
    const api = apiFor(f, { runsBody });
    await expect(sync(f, api)).rejects.toThrow(/deployment run/);
    expect(api.dispatches()).toHaveLength(0);
  });

  it("does not accept an exact run with contradictory status as successful", async () => {
    const f = apiFixture();
    const api = apiFor(f, {
      runs: [
        deployment(f.baseSha, { status: "queued", conclusion: "success" }),
      ],
    });
    await expect(sync(f, api)).rejects.toThrow(
      "inconsistent deployment status",
    );
    expect(api.dispatches()).toHaveLength(0);
  });

  it("rejects stale main HEAD evidence even if an old exact success exists", async () => {
    const f = apiFixture();
    const api = apiFor(f, {
      runs: [deployment(f.baseSha)],
      refSha: (request) => (request === 1 ? f.baseSha : "a".repeat(40)),
    });
    await expect(sync(f, api)).rejects.toThrow("main changed during sync");
    expect(api.dispatches()).toHaveLength(0);
  });

  it("bounds hanging API calls even if a transport ignores abort", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn<typeof fetch>(() => new Promise(() => {}));
    const pending = runUpstreamSync(
      {
        repository: REPOSITORY,
        credentialConfigured: true,
        ghToken: "workflow-token",
      },
      { fetchImpl, apiTimeoutMs: 25 },
    );
    const assertion = expect(pending).rejects.toThrow("timed out after 25 ms");
    await vi.advanceTimersByTimeAsync(25);
    await assertion;
    expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
});

describe("guards and workflow contract", { timeout: 60_000 }, () => {
  it.each([
    CANONICAL_REPOSITORY,
    "CXYQIYUE/Demo-Flare-Blog",
  ])("refuses canonical self-sync for %s before API or Git", async (repository) => {
    const git = vi.fn<GitRunner>();
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(
      runUpstreamSync(
        { repository, credentialConfigured: true, ghToken: "workflow-token" },
        { git, fetchImpl },
      ),
    ).rejects.toThrow("canonical repository");
    expect(git).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    "",
    "owner/repo/extra",
    "owner/..",
    "-owner/repo",
    "owner/repo?x=1",
    "owner/repo\n",
    "https://github.com/o/r",
  ])("rejects invalid repository %s", (value) => {
    expect(() => validateRepository(value)).toThrow("strict owner/repo");
  });

  it("rejects a missing dedicated checkout token before any API or Git call", async () => {
    const git = vi.fn<GitRunner>();
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(
      runUpstreamSync(
        {
          repository: REPOSITORY,
          credentialConfigured: false,
          ghToken: "workflow-token",
        },
        { git, fetchImpl },
      ),
    ).rejects.toThrow("UPSTREAM_SYNC_TOKEN");
    expect(git).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects a missing workflow token", async () => {
    const git = vi.fn<GitRunner>();
    await expect(
      runUpstreamSync(
        { repository: REPOSITORY, credentialConfigured: true, ghToken: "" },
        { git },
      ),
    ).rejects.toThrow("GH_TOKEN");
    expect(git).not.toHaveBeenCalled();
  });

  it("refuses a non-main default before any Git mutations", async () => {
    const f = apiFixture();
    const api = apiFor(f, { defaultBranch: "trunk" });
    await expect(sync(f, api)).rejects.toThrow("default branch to be main");
    expect(f.commands).toHaveLength(0);
  });

  it("does not trust repository metadata for another target", async () => {
    const f = apiFixture();
    const api = apiFor(f, {
      metadata: { full_name: CANONICAL_REPOSITORY, default_branch: "main" },
    });
    await expect(sync(f, api)).rejects.toThrow("mismatching or malformed");
    expect(f.commands).toHaveLength(0);
  });

  it("refuses inactive deployment workflow before syncing", async () => {
    const f = apiFixture();
    const api = apiFor(f, {
      workflow: {
        id: WORKFLOW_ID,
        path: ".github/workflows/deploy.yml",
        state: "disabled_manually",
      },
    });
    await expect(sync(f, api)).rejects.toThrow("must exist and be active");
    expect(f.commands).toHaveLength(0);
  });

  it("refuses an unexpected origin before fetch or push", async () => {
    const f = apiFixture();
    const git: GitRunner = (args) =>
      args[0] === "remote"
        ? { status: 0, stdout: "https://github.com/other/repo.git", stderr: "" }
        : f.git(args);
    await expect(sync(f, apiFor(f), {}, { git })).rejects.toThrow(
      "Origin must point only",
    );
    expect(f.commands).toHaveLength(0);
  });

  it("refuses a dirty checkout", async () => {
    const f = fixture();
    writeFileSync(join(f.checkout, "untracked.txt"), "do not discard");
    await expect(sync(f, apiFor(f))).rejects.toThrow("clean checkout");
    expect(f.head()).toBe(f.baseSha);
    expect(readFileSync(join(f.checkout, "untracked.txt"), "utf8")).toBe(
      "do not discard",
    );
  });

  it("keeps recovery enabled, hourly schedule, separate concurrency and Actions-only credentials", () => {
    const workflow = readFileSync(
      resolve(".github/workflows/upstream-sync.yml"),
      "utf8",
    );
    expect(workflow).toContain('cron: "23 * * * *"');
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).toContain("contents: write");
    expect(workflow).toContain("actions: write");
    expect(workflow).toContain("group: upstream-sync");
    expect(workflow).toContain("cancel-in-progress: false");
    expect(workflow).toContain(
      "if: github.repository != 'cxyqiyue/demo-flare-blog'",
    );
    expect(workflow).toContain("uses: actions/checkout@v7");
    expect(workflow).toContain("ref: main");
    expect(workflow).toContain("fetch-depth: 0");
    expect(workflow).toContain(
      "token: ${{ secrets.UPSTREAM_SYNC_TOKEN || github.token }}",
    );
    expect(workflow).toContain("uses: actions/setup-node@v7");
    expect(workflow).toContain("node-version: 24");
    expect(workflow).toContain(
      "UPSTREAM_SYNC_TOKEN_CONFIGURED: ${{ secrets.UPSTREAM_SYNC_TOKEN != '' }}",
    );
    expect(workflow).toContain("GH_TOKEN: ${{ github.token }}");
    expect(workflow).toContain("run: node scripts/upstream-sync.ts");
    expect(workflow).not.toMatch(
      /npm |bun |pnpm |fork\.parent|production-operations/,
    );
  });
});
