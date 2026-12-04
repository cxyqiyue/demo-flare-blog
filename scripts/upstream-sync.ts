import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const CANONICAL_REPOSITORY = "cxyqiyue/demo-flare-blog";
export const CANONICAL_URL = "https://github.com/cxyqiyue/demo-flare-blog.git";
export const TARGET_BRANCH = "main";
export const MERGE_MESSAGE =
  "chore(sync): merge cxyqiyue/demo-flare-blog main [skip ci]";
const DEPLOY_WORKFLOW = "deploy.yml";
const DEPLOY_PATH = ".github/workflows/deploy.yml";
const UPSTREAM_REF = "refs/remotes/upstream-sync/main";
const TARGET_REF = "refs/remotes/origin/main";
const API_TIMEOUT_MS = 15_000;
const SHA_PATTERN = /^[0-9a-f]{40}$/;
const RUNNING_STATUSES = new Set([
  "queued",
  "in_progress",
  "requested",
  "waiting",
  "pending",
]);
const COMPLETED_CONCLUSIONS = new Set([
  "success",
  "failure",
  "cancelled",
  "timed_out",
  "action_required",
  "neutral",
  "skipped",
  "stale",
  "startup_failure",
]);

export type GitResult = { status: number; stdout: string; stderr: string };
export type GitRunner = (args: readonly string[]) => GitResult;
export type SyncOptions = {
  repository: string | undefined;
  credentialConfigured: boolean;
  ghToken: string | undefined;
  cwd?: string;
  summaryPath?: string;
};
// Tests inject a transport, not an upstream option. The CLI has no source override.
export type SyncDependencies = {
  git?: GitRunner;
  fetchImpl?: typeof fetch;
  apiTimeoutMs?: number;
  log?: (message: string) => void;
};
export type SyncResult = {
  repository: string;
  sha: string;
  sync: "merged" | "already-synced";
  deployment: "dispatched" | "already-successful" | "already-running";
};

type JsonObject = Record<string, unknown>;
type DeployEvidence = "already-successful" | "already-running" | undefined;

function object(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function validateRepository(value: string | undefined): string {
  if (
    !value ||
    value !== value.trim() ||
    !/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?\/[a-z\d._-]{1,100}$/i.test(value) ||
    [".", ".."].includes(value.split("/")[1])
  ) {
    throw new Error(
      "GITHUB_REPOSITORY must be a strict owner/repo name for the target fork.",
    );
  }
  if (value.toLowerCase() === CANONICAL_REPOSITORY) {
    throw new Error(
      `Automatic upstream sync is disabled on the canonical repository ${CANONICAL_REPOSITORY}. Run it only in your fork.`,
    );
  }
  return value;
}

export function createGitRunner(cwd: string): GitRunner {
  return (args) => {
    const result = spawnSync("git", [...args], {
      cwd,
      encoding: "utf8",
      timeout: 120_000,
      maxBuffer: 4 * 1024 * 1024,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
        GCM_INTERACTIVE: "never",
      },
    });
    return {
      status: result.status ?? -1,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
    };
  };
}

function checkedGit(
  git: GitRunner,
  args: readonly string[],
  failure: string,
): string {
  const result = git(args);
  // Do not echo git stderr/URLs: a credential helper may include sensitive text.
  if (result.status !== 0) throw new Error(failure);
  return result.stdout.trim();
}

function validateOrigin(git: GitRunner, repository: string): void {
  for (const push of [false, true]) {
    const args = [
      "remote",
      "get-url",
      ...(push ? ["--push"] : []),
      "--all",
      "origin",
    ];
    const value = checkedGit(
      git,
      args,
      "Cannot inspect origin. Checkout this fork main using actions/checkout before running sync.",
    );
    const urls = value.split(/\r?\n/);
    if (
      urls.length !== 1 ||
      ![
        `https://github.com/${repository}`.toLowerCase(),
        `https://github.com/${repository}.git`.toLowerCase(),
      ].includes(urls[0].toLowerCase())
    ) {
      throw new Error(
        "Origin must point only to GITHUB_REPOSITORY on https://github.com for both fetch and push. Restore the workflow checkout configuration; no sync was attempted.",
      );
    }
  }
}

function shaFromGit(git: GitRunner, ref: string): string {
  const sha = checkedGit(
    git,
    ["rev-parse", "--verify", ref],
    `Cannot resolve ${ref}.`,
  );
  if (!SHA_PATTERN.test(sha)) throw new Error(`Invalid commit SHA for ${ref}.`);
  return sha;
}

function apiClient(
  repository: string,
  token: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
) {
  return async (
    path: string,
    operation: string,
    body?: JsonObject,
  ): Promise<unknown> => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(
          new Error(
            `GitHub API timed out after ${timeoutMs} ms while ${operation}. Re-run upstream sync to recover.`,
          ),
        );
      }, timeoutMs);
    });
    try {
      return await Promise.race([
        (async () => {
          let response: Response;
          try {
            response = await fetchImpl(
              `https://api.github.com/repos/${repository}${path}`,
              {
                method: body ? "POST" : "GET",
                headers: {
                  Accept: "application/vnd.github+json",
                  Authorization: `Bearer ${token}`,
                  "X-GitHub-Api-Version": "2022-11-28",
                  "Cache-Control": "no-cache",
                  ...(body ? { "Content-Type": "application/json" } : {}),
                },
                ...(body ? { body: JSON.stringify(body) } : {}),
                cache: "no-store",
                signal: controller.signal,
              },
            );
          } catch {
            if (controller.signal.aborted)
              throw new Error(
                `GitHub API timed out while ${operation}. Re-run upstream sync to recover.`,
              );
            throw new Error(
              `GitHub API could not be reached while ${operation}. No deployment state was confirmed; re-run upstream sync.`,
            );
          }
          if (response.status < 200 || response.status >= 300) {
            throw new Error(
              `GitHub API failed while ${operation} (HTTP ${response.status}). Check the workflow GITHUB_TOKEN contents:write and actions:write permissions, repository Actions settings, and re-run upstream sync.`,
            );
          }
          // Dispatch accepts every 2xx, including 200 and empty 204 responses.
          if (body) return undefined;
          try {
            return await response.json();
          } catch {
            throw new Error(
              `GitHub API returned malformed JSON while ${operation}. Re-run upstream sync; deployment state is unknown.`,
            );
          }
        })(),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
}

type ApiClient = ReturnType<typeof apiClient>;

async function validateSettings(
  api: ApiClient,
  repository: string,
): Promise<number> {
  const repo = await api("", "reading the target repository settings");
  if (
    !object(repo) ||
    typeof repo.full_name !== "string" ||
    repo.full_name.toLowerCase() !== repository.toLowerCase() ||
    typeof repo.default_branch !== "string"
  ) {
    throw new Error(
      "GitHub API returned mismatching or malformed target repository settings. No sync was attempted.",
    );
  }
  if (repo.default_branch !== TARGET_BRANCH) {
    throw new Error(
      "Automatic sync requires the default branch to be main because deploy.yml only deploys main. Set this fork default branch to main, then re-run upstream sync.",
    );
  }
  const workflow = await api(
    `/actions/workflows/${DEPLOY_WORKFLOW}`,
    "checking deploy.yml",
  );
  if (
    !object(workflow) ||
    !Number.isSafeInteger(workflow.id) ||
    Number(workflow.id) <= 0 ||
    workflow.path !== DEPLOY_PATH ||
    workflow.state !== "active"
  ) {
    throw new Error(
      "deploy.yml must exist and be active in this fork. Enable its Actions workflow and re-run upstream sync.",
    );
  }
  return Number(workflow.id);
}

async function verifyTargetHead(api: ApiClient, sha: string): Promise<void> {
  const ref = await api("/git/ref/heads/main", "verifying current main HEAD");
  if (
    !object(ref) ||
    ref.ref !== "refs/heads/main" ||
    !object(ref.object) ||
    ref.object.type !== "commit" ||
    typeof ref.object.sha !== "string" ||
    !SHA_PATTERN.test(ref.object.sha)
  ) {
    throw new Error(
      "GitHub API returned malformed main HEAD evidence. No deployment state was confirmed; re-run upstream sync.",
    );
  }
  if (ref.object.sha !== sha) {
    throw new Error(
      "main changed during sync, or GitHub has not yet exposed its new HEAD. No deployment state was confirmed; re-run upstream sync against the refreshed main. No force push was attempted.",
    );
  }
}

function evidenceFromRun(
  run: unknown,
  repository: string,
  sha: string,
  workflowId: number,
): DeployEvidence {
  if (
    !object(run) ||
    run.head_sha !== sha ||
    run.head_branch !== TARGET_BRANCH ||
    run.workflow_id !== workflowId ||
    ![
      DEPLOY_PATH,
      `${DEPLOY_PATH}@main`,
      `${DEPLOY_PATH}@refs/heads/main`,
    ].includes(String(run.path)) ||
    !["push", "workflow_dispatch"].includes(String(run.event)) ||
    !object(run.repository) ||
    typeof run.repository.full_name !== "string" ||
    run.repository.full_name.toLowerCase() !== repository.toLowerCase() ||
    !object(run.head_repository) ||
    typeof run.head_repository.full_name !== "string" ||
    run.head_repository.full_name.toLowerCase() !== repository.toLowerCase()
  ) {
    return undefined;
  }
  if (!Number.isSafeInteger(run.id) || Number(run.id) <= 0) {
    throw new Error(
      "GitHub API returned malformed deployment run evidence. Re-run upstream sync; deployment state is unknown.",
    );
  }
  if (RUNNING_STATUSES.has(String(run.status)) && run.conclusion === null) {
    return "already-running";
  }
  if (
    run.status !== "completed" ||
    !COMPLETED_CONCLUSIONS.has(String(run.conclusion))
  ) {
    throw new Error(
      "GitHub API returned an inconsistent deployment status. Re-run upstream sync; deployment state is unknown.",
    );
  }
  return run.conclusion === "success" ? "already-successful" : undefined;
}

async function findDeployment(
  api: ApiClient,
  repository: string,
  sha: string,
  workflowId: number,
): Promise<DeployEvidence> {
  let total: number | undefined;
  // GitHub caps filtered workflow-run searches at 1,000. Fail on incomplete
  // evidence instead of silently treating a missing page as "not deployed".
  for (let page = 1; page <= 10; page++) {
    const query = new URLSearchParams({
      branch: TARGET_BRANCH,
      head_sha: sha,
      exclude_pull_requests: "true",
      per_page: "100",
      page: String(page),
    });
    const body = await api(
      `/actions/workflows/${DEPLOY_WORKFLOW}/runs?${query}`,
      "reading deployment runs for current main HEAD",
    );
    if (
      !object(body) ||
      !Number.isSafeInteger(body.total_count) ||
      Number(body.total_count) < 0 ||
      Number(body.total_count) > 1_000 ||
      !Array.isArray(body.workflow_runs) ||
      (total !== undefined && total !== body.total_count)
    ) {
      throw new Error(
        "GitHub API returned incomplete or changing deployment run evidence. Inspect Actions and re-run upstream sync; deployment state is unknown.",
      );
    }
    total = Number(body.total_count);
    const expected = Math.min(100, Math.max(0, total - (page - 1) * 100));
    if (body.workflow_runs.length !== expected) {
      throw new Error(
        "GitHub API returned an incomplete deployment run page. Re-run upstream sync; deployment state is unknown.",
      );
    }
    for (const run of body.workflow_runs) {
      const evidence = evidenceFromRun(run, repository, sha, workflowId);
      if (evidence) return evidence;
    }
    if (page * 100 >= total) return undefined;
  }
  throw new Error(
    "Cannot verify all deployments for current main HEAD. Inspect Actions and re-run upstream sync.",
  );
}

function writeSummary(path: string | undefined, text: string): void {
  if (path) appendFileSync(path, `${text}\n`, "utf8");
}

export async function runUpstreamSync(
  options: SyncOptions,
  dependencies: SyncDependencies = {},
): Promise<SyncResult> {
  let pushedSha: string | undefined;
  try {
    // These guards precede API calls, git operations and any mutations.
    const repository = validateRepository(options.repository);
    if (!options.credentialConfigured) {
      throw new Error(
        "Add the repository Actions secret UPSTREAM_SYNC_TOKEN: a fine-grained PAT limited to this fork with Contents (write) and Workflows (write). Keep it only in GitHub Actions; then re-run upstream sync.",
      );
    }
    if (!options.ghToken?.trim()) {
      throw new Error(
        "GH_TOKEN must be the workflow github.token with contents:write and actions:write permissions so deploy.yml can be checked and dispatched.",
      );
    }
    const api = apiClient(
      repository,
      options.ghToken,
      dependencies.fetchImpl ?? fetch,
      dependencies.apiTimeoutMs ?? API_TIMEOUT_MS,
    );
    const workflowId = await validateSettings(api, repository);
    const git =
      dependencies.git ?? createGitRunner(options.cwd ?? process.cwd());
    validateOrigin(git, repository);
    const dirty = checkedGit(
      git,
      ["status", "--porcelain"],
      "Cannot inspect checkout state.",
    );
    if (
      dirty ||
      git(["rev-parse", "--verify", "-q", "MERGE_HEAD"]).status === 0
    ) {
      throw new Error(
        "Sync requires a clean checkout without an unfinished merge. Resolve local changes and re-run the workflow using a fresh checkout.",
      );
    }
    checkedGit(
      git,
      [
        "fetch",
        "--no-tags",
        "--no-recurse-submodules",
        "origin",
        `refs/heads/main:${TARGET_REF}`,
      ],
      "Cannot refresh origin/main. Check fork access and the main branch, then re-run upstream sync. No push was attempted.",
    );
    checkedGit(
      git,
      [
        "fetch",
        "--no-tags",
        "--no-recurse-submodules",
        CANONICAL_URL,
        `refs/heads/main:${UPSTREAM_REF}`,
      ],
      `Cannot fetch verified upstream ${CANONICAL_REPOSITORY} main. Check source availability and re-run upstream sync. No push was attempted.`,
    );
    checkedGit(
      git,
      ["switch", "--detach", TARGET_REF],
      "Cannot base sync on refreshed origin/main. Re-run upstream sync using a fresh checkout; no push was attempted.",
    );
    const upstreamSha = shaFromGit(git, UPSTREAM_REF);
    const ancestor = git(["merge-base", "--is-ancestor", upstreamSha, "HEAD"]);
    let sync: SyncResult["sync"] = "already-synced";
    if (ancestor.status === 1) {
      const merge = git([
        "-c",
        "user.name=github-actions[bot]",
        "-c",
        "user.email=41898282+github-actions[bot]@users.noreply.github.com",
        "-c",
        "commit.gpgsign=false",
        "merge",
        "--no-ff",
        "--no-edit",
        "-m",
        MERGE_MESSAGE,
        upstreamSha,
      ]);
      if (merge.status !== 0) {
        const aborted = git(["merge", "--abort"]).status === 0;
        throw new Error(
          `Upstream merge failed (conflict or incompatible history). ${aborted ? "The local merge was aborted." : "No merge could be completed; discard this disposable checkout."} Remote main is unchanged. Resolve the upstream conflicts on a local branch, merge the resolution into main, then re-run upstream sync.`,
        );
      }
      checkedGit(
        git,
        ["push", "origin", "HEAD:refs/heads/main"],
        "Normal push to main was rejected or failed. Check branch protection/rulesets, allow the selected fork PAT Contents (write) and Workflows (write), and re-run upstream sync. A concurrent main update is preserved; no reset, force push or destructive retry was attempted.",
      );
      pushedSha = shaFromGit(git, "HEAD");
      sync = "merged";
    } else if (ancestor.status !== 0) {
      throw new Error(
        "Cannot compare upstream history with main. Check that the histories are related and re-run upstream sync; no push was attempted.",
      );
    }
    const sha = shaFromGit(git, "HEAD");
    await verifyTargetHead(api, sha);
    const evidence = await findDeployment(api, repository, sha, workflowId);
    // A competing push while querying runs must not authorize skipping or
    // dispatching based on an older commit. Dispatch itself targets main.
    await verifyTargetHead(api, sha);
    if (!evidence) {
      await api(
        `/actions/workflows/${DEPLOY_WORKFLOW}/dispatches`,
        "dispatching deploy.yml on main",
        { ref: TARGET_BRANCH },
      );
    }
    const result: SyncResult = {
      repository,
      sha,
      sync,
      deployment: evidence ?? "dispatched",
    };
    const deploymentMessage =
      evidence === "already-successful"
        ? "deploy.yml already succeeded for this exact main HEAD; no dispatch was needed."
        : evidence === "already-running"
          ? "deploy.yml is already queued or running for this exact main HEAD; no duplicate dispatch was sent."
          : "deploy.yml was explicitly dispatched on main. This confirms acceptance, not deployment completion.";
    const text = `### Upstream sync\n\n${sync === "merged" ? "Merged" : "Already includes"} ${CANONICAL_REPOSITORY} main while preserving fork commits.\n\nVerified target main HEAD: \`${sha}\`.\n\n${deploymentMessage}`;
    writeSummary(options.summaryPath, text);
    dependencies.log?.(text);
    return result;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Upstream sync failed.";
    const recovery = pushedSha
      ? `\n\nThe sync push succeeded at \`${pushedSha}\`. Deployment is not confirmed. Re-run this workflow (workflow_dispatch); an already-synced run will check the current main HEAD and retry deploy.yml when needed.`
      : "\n\nSync/deployment is not confirmed. Correct the error and re-run this workflow (workflow_dispatch).";
    writeSummary(
      options.summaryPath,
      `### Upstream sync failed\n\n${message}${recovery}`,
    );
    throw error;
  }
}

export async function main(
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  try {
    await runUpstreamSync(
      {
        repository: env.GITHUB_REPOSITORY,
        credentialConfigured: env.UPSTREAM_SYNC_TOKEN_CONFIGURED === "true",
        ghToken: env.GH_TOKEN,
        summaryPath: env.GITHUB_STEP_SUMMARY,
      },
      { log: console.log },
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Upstream sync failed.";
    console.error(
      `::error::${message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`,
    );
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await main();
}
