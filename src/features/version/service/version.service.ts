import { z } from "zod";
import * as CacheService from "@/features/cache/cache.service";
import type {
  UpdateCheckResult,
  WorkflowStatus,
} from "@/features/version/version.schema";
import {
  CANONICAL_REPOSITORY,
  CommitShaSchema,
  RepositorySchema,
  UpdateCheckResultSchema,
  VERSION_CACHE_KEYS,
  WorkflowConclusionSchema,
  WorkflowRunStatusSchema,
} from "@/features/version/version.schema";
import { serverEnv } from "@/lib/env/server.env";
import type { Result } from "@/lib/errors";
import { err, ok } from "@/lib/errors";

const ApiRunSchema = z.object({
  id: z.number().int().positive(),
  head_sha: CommitShaSchema,
  head_branch: z.string(),
  event: z.string(),
  status: WorkflowRunStatusSchema,
  conclusion: WorkflowConclusionSchema.nullable(),
  updated_at: z.string().datetime(),
});
const RunsSchema = z.object({ workflow_runs: z.array(ApiRunSchema) });
const WorkflowSchema = z.object({
  state: z.enum([
    "active",
    "deleted",
    "disabled_fork",
    "disabled_inactivity",
    "disabled_manually",
  ]),
});
const RepoSchema = z.object({
  full_name: RepositorySchema,
  default_branch: z.string(),
});
const HeadSchema = z.object({ sha: CommitShaSchema });
const CompareSchema = z.object({
  status: z.enum(["identical", "ahead", "behind", "diverged"]),
});
const pending = (workflow: WorkflowStatus) =>
  workflow.lastRun !== null && workflow.lastRun.status !== "completed";
const failed = (workflow: WorkflowStatus) =>
  workflow.lastRun?.status === "completed" &&
  workflow.lastRun.conclusion !== "success";

/** Read-only evidence. The dedicated Actions write token is never a runtime input. */
export async function checkForUpdate(
  context: BaseContext & { executionCtx: ExecutionContext },
  force = false,
): Promise<Result<UpdateCheckResult, { reason: "FETCH_FAILED" }>> {
  const repo = RepositorySchema.safeParse(__BUILD_REPOSITORY__);
  const sha = CommitShaSchema.safeParse(__BUILD_SHA__);
  const repository = repo.success ? repo.data : null;
  const deployedSha = sha.success ? sha.data : null;
  const setupUrl = `https://github.com/${CANONICAL_REPOSITORY}#自动同步上游与部署`;
  const actionsUrl = repository
    ? `https://github.com/${repository}/actions`
    : null;
  const workflowUrl = (name: string) =>
    `https://github.com/${repository ?? CANONICAL_REPOSITORY}/actions/workflows/${name}.yml`;
  const empty = (): UpdateCheckResult => ({
    currentVersion: __APP_VERSION__,
    repository,
    deployedSha,
    repositorySha: null,
    upstreamSha: null,
    comparison: "unknown",
    state: repository && deployedSha ? "unknown" : "unconfigured",
    sync: {
      state: "unknown",
      url: workflowUrl("upstream-sync"),
      lastRun: null,
    },
    deploy: { state: "unknown", url: workflowUrl("deploy"), lastRun: null },
    checkedAt: Date.now(),
    setupUrl,
    actionsUrl,
  });
  if (!repository || !deployedSha) return ok(empty());
  if (repository.toLowerCase() === CANONICAL_REPOSITORY.toLowerCase()) {
    return ok({ ...empty(), state: "source" });
  }

  const githubToken = serverEnv(context.env).GITHUB_TOKEN;
  // Key identity includes provenance and access mode, never the credential itself.
  const cacheKey = [
    ...VERSION_CACHE_KEYS.updateCheck,
    repository,
    deployedSha,
    __APP_VERSION__,
    githubToken ? "authenticated" : "public",
  ];
  const fetcher = async (): Promise<UpdateCheckResult> => {
    const result = empty();
    const headers: Record<string, string> = {
      "User-Agent": "demo-flare-blog",
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    if (githubToken) headers.Authorization = `Bearer ${githubToken}`;
    const api = async (path: string) => {
      const response = await fetch(`https://api.github.com/repos/${path}`, {
        headers,
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok && response.status !== 404) {
        throw new Error(`GitHub status API error: ${response.status}`);
      }
      return response;
    };
    const json = async (path: string) => {
      const response = await api(path);
      if (!response.ok)
        throw new Error("GitHub status resource unavailable: 404");
      return response.json();
    };
    const workflow = async (
      name: string,
      head?: string,
    ): Promise<WorkflowStatus> => {
      const url = workflowUrl(name);
      const metadata = await api(`${repository}/actions/workflows/${name}.yml`);
      if (metadata.status === 404)
        return { state: "missing", url, lastRun: null };
      const { state } = WorkflowSchema.parse(await metadata.json());
      const runs = RunsSchema.parse(
        await json(
          `${repository}/actions/workflows/${name}.yml/runs?branch=main&per_page=20${head ? `&head_sha=${head}` : ""}`,
        ),
      );
      const latest = runs.workflow_runs
        .filter(
          (run) =>
            run.head_branch === "main" &&
            (!head || run.head_sha === head) &&
            (name !== "deploy" ||
              ["push", "workflow_dispatch"].includes(run.event)),
        )
        .sort(
          (a, b) =>
            Date.parse(b.updated_at) - Date.parse(a.updated_at) || b.id - a.id,
        )[0];
      return {
        state: state === "active" ? "active" : "disabled",
        url,
        lastRun: latest
          ? {
              id: latest.id,
              sha: latest.head_sha,
              status: latest.status,
              conclusion: latest.conclusion,
              updatedAt: latest.updated_at,
              url: `https://github.com/${repository}/actions/runs/${latest.id}`,
            }
          : null,
      };
    };
    try {
      const metadata = RepoSchema.parse(await json(repository));
      if (metadata.full_name.toLowerCase() !== repository.toLowerCase())
        throw new Error("GitHub repository mismatch");
      if (metadata.default_branch !== "main")
        return { ...result, state: "unsupported" };
      result.repositorySha = HeadSchema.parse(
        await json(`${repository}/commits/main`),
      ).sha;
      result.upstreamSha = HeadSchema.parse(
        await json(`${CANONICAL_REPOSITORY}/commits/main`),
      ).sha;
      result.comparison = CompareSchema.parse(
        await json(
          `${repository}/compare/${result.upstreamSha}...${deployedSha}`,
        ),
      ).status;
      result.sync = await workflow("upstream-sync");
      result.deploy = await workflow("deploy", result.repositorySha);
      if (repository.toLowerCase() === CANONICAL_REPOSITORY.toLowerCase()) {
        // This customized source never imports the fork-network parent's code.
        result.state = "source";
      } else if (
        result.sync.state === "missing" ||
        result.deploy.state === "missing"
      ) {
        result.state = "setup_required";
      } else if (
        result.sync.state === "disabled" ||
        result.deploy.state === "disabled"
      ) {
        result.state = "disabled";
      } else if (failed(result.sync)) {
        result.state = "sync_failed";
      } else if (pending(result.sync)) {
        result.state = "syncing";
      } else if (failed(result.deploy)) {
        result.state = "deploy_failed";
      } else if (pending(result.deploy)) {
        result.state = "deploying";
      } else if (
        !githubToken ||
        result.sync.lastRun?.conclusion !== "success"
      ) {
        // Workflow presence/public metadata cannot establish credential setup.
        result.state = "unverified";
      } else if (
        Date.now() - Date.parse(result.sync.lastRun.updatedAt) >
        3 * 60 * 60 * 1000
      ) {
        result.state = "delayed";
      } else if (result.repositorySha !== deployedSha) {
        result.state = "pending_deploy";
      } else if (
        result.comparison === "behind" ||
        result.comparison === "diverged"
      ) {
        result.state = "pending_sync";
      } else if (result.deploy.lastRun?.conclusion !== "success") {
        result.state = "unverified";
      } else {
        result.state = "current";
      }
      return UpdateCheckResultSchema.parse(result);
    } catch (error) {
      console.error(
        JSON.stringify({
          message: "automatic sync status unavailable",
          error:
            error instanceof Error ? error.message : "Invalid GitHub response",
        }),
      );
      return { ...empty(), state: "unknown" };
    }
  };
  try {
    if (force) {
      const data = await fetcher();
      context.executionCtx.waitUntil(
        CacheService.set(context, cacheKey, JSON.stringify(data), {
          ttl: "10m",
        }),
      );
      return ok(data);
    }
    return ok(
      await CacheService.get(
        context,
        cacheKey,
        UpdateCheckResultSchema,
        fetcher,
        { ttl: "10m" },
      ),
    );
  } catch {
    return err({ reason: "FETCH_FAILED" });
  }
}
