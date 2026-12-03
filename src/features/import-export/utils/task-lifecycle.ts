import * as TaskProgressRepo from "../data/task-progress.data";
import { type TaskProgress, TaskProgressSchema } from "../import-export.schema";

export const IMPORT_STARTUP_STALE_MS = 10 * 60 * 1000;

/** A late create response cannot revive a startup already reconciled as failed. */
export async function claimImportStartup(
  env: Env,
  taskId: string,
): Promise<boolean> {
  const row = await TaskProgressRepo.getTaskProgress(env, taskId);
  if (!row || row.type !== "import")
    throw new Error("Missing import ownership receipt");
  const progress = TaskProgressSchema.parse(JSON.parse(row.progressJson));
  if (progress.status === "failed" || progress.status === "completed")
    return false;
  if (!progress.startup) return true; // Existing in-flight pre-upgrade workflows.
  if (
    progress.startup.workflowId !== taskId ||
    progress.startup.phase !== "dispatching"
  )
    throw new Error("Import workflow startup ownership mismatch");
  const changed = await retryTaskOperation(() =>
    TaskProgressRepo.compareAndSetTaskProgress(
      env,
      taskId,
      "import",
      row.progressJson,
      JSON.stringify({ ...progress, status: "processing", startup: undefined }),
    ),
  );
  if (changed) return true;
  const latest = await TaskProgressRepo.getTaskProgress(env, taskId);
  if (!latest) throw new Error("Missing import ownership receipt");
  const actual = TaskProgressSchema.parse(JSON.parse(latest.progressJson));
  return actual.status === "processing" && !actual.startup;
}

/** Short transient failures retry here; Workflow step retries remain durable. */
export async function retryTaskOperation<T>(
  operation: () => Promise<T>,
): Promise<T> {
  let failure: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await operation();
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

export async function persistTaskProgress(
  env: Env,
  taskId: string,
  type: "import" | "export",
  progress: TaskProgress,
) {
  await retryTaskOperation(() =>
    TaskProgressRepo.saveTaskProgress(
      env,
      taskId,
      type,
      JSON.stringify(progress),
    ),
  );
}
