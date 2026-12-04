import { z } from "zod";

export const CANONICAL_REPOSITORY = "cxyqiyue/demo-flare-blog";
export const RepositorySchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/);
export const CommitShaSchema = z.string().regex(/^[a-f0-9]{40}$/i);

export const UpdateStateSchema = z.enum([
  "unconfigured",
  "source",
  "setup_required",
  "disabled",
  "unverified",
  "syncing",
  "sync_failed",
  "deploying",
  "deploy_failed",
  "pending_sync",
  "pending_deploy",
  "current",
  "unknown",
  "unsupported",
  "delayed",
]);
export const WorkflowRunStatusSchema = z.enum([
  "queued",
  "in_progress",
  "completed",
  "waiting",
  "pending",
  "requested",
]);
export const WorkflowConclusionSchema = z.enum([
  "success",
  "failure",
  "neutral",
  "cancelled",
  "skipped",
  "timed_out",
  "action_required",
  "stale",
  "startup_failure",
]);
export const WorkflowRunSchema = z.object({
  id: z.number().int().positive(),
  sha: CommitShaSchema,
  status: WorkflowRunStatusSchema,
  conclusion: WorkflowConclusionSchema.nullable(),
  updatedAt: z.string().datetime(),
  url: z.string().url(),
});
export const WorkflowStatusSchema = z.object({
  state: z.enum(["active", "disabled", "missing", "unknown"]),
  url: z.string().url(),
  lastRun: WorkflowRunSchema.nullable(),
});

export const UpdateCheckResultSchema = z.object({
  currentVersion: z.string(),
  repository: RepositorySchema.nullable(),
  deployedSha: CommitShaSchema.nullable(),
  repositorySha: CommitShaSchema.nullable(),
  upstreamSha: CommitShaSchema.nullable(),
  comparison: z.enum(["identical", "ahead", "behind", "diverged", "unknown"]),
  state: UpdateStateSchema,
  sync: WorkflowStatusSchema,
  deploy: WorkflowStatusSchema,
  checkedAt: z.number(),
  setupUrl: z.string().url(),
  actionsUrl: z.string().url().nullable(),
});

export type UpdateCheckResult = z.infer<typeof UpdateCheckResultSchema>;
export type UpdateState = z.infer<typeof UpdateStateSchema>;
export type WorkflowStatus = z.infer<typeof WorkflowStatusSchema>;
export const VERSION_CACHE_KEYS = {
  updateCheck: ["version", "automatic-sync-v1"] as const,
} as const;
