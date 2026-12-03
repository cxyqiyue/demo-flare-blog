import * as CacheService from "@/features/cache/cache.service";
import { serverEnv } from "@/lib/env/server.env";
import { err, ok } from "@/lib/errors";
import { m } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";
import { cleanupIncompleteImports } from "./data/native-import.data";
import * as TaskProgressRepo from "./data/task-progress.data";
import type { StartExportInput, TaskProgress } from "./import-export.schema";
import {
  IMPORT_EXPORT_CACHE_KEYS,
  IMPORT_EXPORT_R2_KEYS,
  TaskProgressSchema,
} from "./import-export.schema";
import { readNativeArchive } from "./utils/native-import";
import {
  IMPORT_STARTUP_STALE_MS,
  persistTaskProgress,
  retryTaskOperation,
} from "./utils/task-lifecycle";
import {
  assertArchivePath,
  assertCompressedSize,
  buildZip,
  parseZip,
  readJsonFile,
  ZIP_BUDGET,
} from "./utils/zip";

function getRequestLocaleOrDefault(env: Env) {
  try {
    return getLocale();
  } catch {
    return serverEnv(env).LOCALE;
  }
}

export async function startExport(
  context: BaseContext,
  input: StartExportInput,
) {
  const taskId = crypto.randomUUID();
  const locale = getRequestLocaleOrDefault(context.env);
  const progress: TaskProgress = {
    status: "pending",
    total: 0,
    completed: 0,
    current: m.import_export_progress_export_pending({}, { locale }),
    errors: [],
    warnings: [],
  };
  await persistTaskProgress(context.env, taskId, "export", progress);
  try {
    await context.env.EXPORT_WORKFLOW.create({
      params: { taskId, postIds: input.postIds, status: input.status, locale },
    });
  } catch (error) {
    await persistTaskProgress(context.env, taskId, "export", {
      ...progress,
      status: "failed",
      current: "",
      warnings: [error instanceof Error ? error.message : String(error)],
    });
    return err({ reason: "WORKFLOW_CREATE_FAILED" });
  }
  return ok({ taskId });
}

export async function startImport(context: BaseContext, files: File[]) {
  if (!files.length) return err({ reason: "NO_FILES" });
  const taskId = crypto.randomUUID();
  const r2Key = IMPORT_EXPORT_R2_KEYS.importZip(taskId);
  const locale = getRequestLocaleOrDefault(context.env);
  let bytes: Uint8Array;
  let mode: "native" | "markdown";
  try {
    const isZip =
      files.length === 1 && files[0].name.toLowerCase().endsWith(".zip");
    if (isZip) {
      assertCompressedSize(files[0].size);
      bytes = new Uint8Array(await files[0].arrayBuffer());
    } else {
      if (files.length > ZIP_BUDGET.entries)
        throw new Error("Archive entry budget exceeded");
      const entries: Record<string, Uint8Array> = Object.create(null);
      const names = new Set<string>();
      let total = 0;
      for (const file of files) {
        assertArchivePath(file.name);
        if (names.has(file.name)) throw new Error("Duplicate archive path");
        names.add(file.name);
        total += file.size;
        if (
          !Number.isSafeInteger(file.size) ||
          file.size < 0 ||
          file.size > ZIP_BUDGET.entryBytes ||
          total > ZIP_BUDGET.totalBytes
        )
          throw new Error("Archive expansion budget exceeded");
      }
      for (const file of files)
        entries[file.name] = new Uint8Array(await file.arrayBuffer());
      bytes = buildZip(entries);
    }
    const zipFiles = parseZip(bytes);
    if (Object.hasOwn(zipFiles, "manifest.json")) {
      const manifest = readJsonFile<{ version?: string }>(
        zipFiles,
        "manifest.json",
      );
      if (!manifest || !["1.0", "2.0"].includes(manifest.version ?? ""))
        throw new Error("Unsupported native archive version");
      readNativeArchive(zipFiles);
      mode = "native";
    } else mode = "markdown";
  } catch (error) {
    console.error(
      "Import archive rejected",
      error instanceof Error ? error.message : String(error),
    );
    return err({ reason: "UPLOAD_FAILED" });
  }
  // Persist the archive ownership/cleanup receipt before the first R2 write.
  let progress: TaskProgress = {
    status: "pending",
    total: 0,
    completed: 0,
    current: m.import_export_progress_import_pending({}, { locale }),
    errors: [],
    warnings: [],
    startup: { workflowId: taskId, startedAt: Date.now(), phase: "uploading" },
    cleanup: { archiveKey: r2Key, state: "pending" },
  };
  await persistTaskProgress(context.env, taskId, "import", progress);
  let uploaded = false;
  let dispatched = false;
  try {
    await context.env.R2.put(r2Key, bytes, {
      httpMetadata: { contentType: "application/zip" },
      customMetadata: { taskId },
    });
    uploaded = true;
    const dispatch: TaskProgress = {
      ...progress,
      startup: {
        workflowId: taskId,
        startedAt: Date.now(),
        phase: "dispatching",
      },
    };
    const claimed = await retryTaskOperation(() =>
      TaskProgressRepo.compareAndSetTaskProgress(
        context.env,
        taskId,
        "import",
        JSON.stringify(progress),
        JSON.stringify(dispatch),
      ),
    );
    if (!claimed) {
      // A stale upload may finish after recovery already deleted its key. Renew
      // the terminal cleanup receipt before deleting this late write as well.
      const row = await TaskProgressRepo.getTaskProgress(context.env, taskId);
      if (row?.type === "import") {
        const actual = TaskProgressSchema.parse(JSON.parse(row.progressJson));
        if (["failed", "completed"].includes(actual.status)) {
          const pending: TaskProgress = {
            ...actual,
            cleanup: { archiveKey: r2Key, state: "pending" },
          };
          const renewed = await retryTaskOperation(() =>
            TaskProgressRepo.compareAndSetTaskProgress(
              context.env,
              taskId,
              "import",
              row.progressJson,
              JSON.stringify(pending),
            ),
          );
          if (renewed) await resumeImportCleanup(context.env, taskId, pending);
        }
      }
      return err({ reason: "WORKFLOW_CREATE_FAILED" });
    }
    progress = dispatch;
    dispatched = true;
    await context.env.IMPORT_WORKFLOW.create({
      id: taskId,
      params: { taskId, r2Key, mode, locale },
    });
  } catch (error) {
    if (dispatched) {
      // create may have reached the platform despite a lost response. Never destroy
      // the source of an active/unknown instance or automatically create another one.
      try {
        if ((await importWorkflowState(context.env, taskId)) !== "missing")
          return ok({ taskId, mode });
      } catch {
        return ok({ taskId, mode });
      }
    }
    const terminal: TaskProgress = {
      ...progress,
      status: "failed",
      current: "",
      warnings: [error instanceof Error ? error.message : String(error)],
    };
    const changed = await retryTaskOperation(() =>
      TaskProgressRepo.compareAndSetTaskProgress(
        context.env,
        taskId,
        "import",
        JSON.stringify(progress),
        JSON.stringify(terminal),
      ),
    );
    if (changed) {
      try {
        await resumeImportCleanup(context.env, taskId, terminal);
      } catch (cleanupError) {
        console.error("Private import cleanup remains pending", cleanupError);
      }
    }
    return err({
      reason: uploaded ? "WORKFLOW_CREATE_FAILED" : "UPLOAD_FAILED",
    });
  }
  return ok({ taskId, mode });
}

async function importWorkflowState(
  env: Env,
  taskId: string,
): Promise<InstanceStatus["status"] | "missing"> {
  try {
    return (await (await env.IMPORT_WORKFLOW.get(taskId)).status()).status;
  } catch (error) {
    // Installed Miniflare uses this exact marker; production may wrap it in ().
    // Timeouts, permission failures and arbitrary HTTP 404s are not absence proof.
    if (
      error instanceof Error &&
      (error.message === "instance.not_found" ||
        error.message.includes("(instance.not_found)"))
    )
      return "missing";
    throw error;
  }
}

async function reconcileImportStartup(
  env: Env,
  taskId: string,
  raw: string,
  progress: TaskProgress,
): Promise<TaskProgress> {
  const startup = progress.startup;
  if (
    progress.status !== "pending" ||
    !startup ||
    startup.workflowId !== taskId ||
    progress.cleanup?.archiveKey !== IMPORT_EXPORT_R2_KEYS.importZip(taskId) ||
    Date.now() - startup.startedAt < IMPORT_STARTUP_STALE_MS
  )
    return progress;
  const state = await importWorkflowState(env, startup.workflowId);
  if (!["missing", "errored", "terminated", "complete"].includes(state))
    return progress;
  const terminal: TaskProgress = {
    ...progress,
    status: "failed",
    current: "",
    warnings: [
      ...progress.warnings,
      `Import startup recovery: workflow ${state}`,
    ],
  };
  const changed = await retryTaskOperation(() =>
    TaskProgressRepo.compareAndSetTaskProgress(
      env,
      taskId,
      "import",
      raw,
      JSON.stringify(terminal),
    ),
  );
  if (changed) return terminal;
  const latest = await TaskProgressRepo.getTaskProgress(env, taskId);
  return latest
    ? TaskProgressSchema.parse(JSON.parse(latest.progressJson))
    : progress;
}

async function resumeImportCleanup(
  env: Env,
  taskId: string,
  progress: TaskProgress,
) {
  if (
    (progress.status !== "completed" && progress.status !== "failed") ||
    progress.cleanup?.state !== "pending"
  )
    return;
  if (progress.cleanup.archiveKey !== IMPORT_EXPORT_R2_KEYS.importZip(taskId))
    throw new Error("Import cleanup ownership mismatch");
  await retryTaskOperation(() => cleanupIncompleteImports(env, taskId));
  await retryTaskOperation(() => env.R2.delete(progress.cleanup!.archiveKey));
  await retryTaskOperation(() =>
    TaskProgressRepo.compareAndSetTaskProgress(
      env,
      taskId,
      "import",
      JSON.stringify(progress),
      JSON.stringify({
        ...progress,
        cleanup: { ...progress.cleanup, state: "completed" },
      }),
    ),
  );
}

export async function getExportProgress(context: BaseContext, taskId: string) {
  return parseProgress(await readProgress(context, taskId, "export"));
}
export async function getImportProgress(context: BaseContext, taskId: string) {
  return parseProgress(await readProgress(context, taskId, "import"));
}

async function readProgress(
  context: BaseContext,
  taskId: string,
  type: "export" | "import",
): Promise<string | null> {
  try {
    const record = await TaskProgressRepo.getTaskProgress(context.env, taskId);
    if (record && record.type === type) {
      const parsed = TaskProgressSchema.safeParse(
        JSON.parse(record.progressJson),
      );
      if (type === "import" && parsed.success) {
        try {
          const progress = await reconcileImportStartup(
            context.env,
            taskId,
            record.progressJson,
            parsed.data,
          );
          await resumeImportCleanup(context.env, taskId, progress);
          const latest = await TaskProgressRepo.getTaskProgress(
            context.env,
            taskId,
          );
          return latest?.progressJson ?? record.progressJson;
        } catch (error) {
          console.error("Private import recovery remains pending", error);
        }
      }
      return record.progressJson;
    }
  } catch (error) {
    console.error("Read task progress from D1 failed", error);
  }
  return CacheService.getRaw(
    context,
    type === "export"
      ? IMPORT_EXPORT_CACHE_KEYS.exportProgress(taskId)
      : IMPORT_EXPORT_CACHE_KEYS.importProgress(taskId),
  );
}
export function getExportDownloadUrl(taskId: string): string {
  return `/api/admin/export/download/${taskId}`;
}
function parseProgress(raw: string | null) {
  if (!raw) return err({ reason: "TASK_NOT_FOUND" });
  try {
    const parsed = TaskProgressSchema.safeParse(JSON.parse(raw));
    return parsed.success
      ? ok(parsed.data)
      : err({ reason: "INVALID_PROGRESS_DATA" });
  } catch {
    return err({ reason: "INVALID_PROGRESS_DATA" });
  }
}
