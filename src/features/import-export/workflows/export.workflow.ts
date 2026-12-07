import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import { WorkflowEntrypoint } from "cloudflare:workers";
import { serverEnv } from "@/lib/env/server.env";
import { m } from "@/paraglide/messages";
import type { TaskProgress } from "../import-export.schema";
import { IMPORT_EXPORT_R2_KEYS } from "../import-export.schema";
import { createNativeExport } from "../utils/native-export";
import {
  persistTaskProgress,
  retryTaskOperation,
} from "../utils/task-lifecycle";

export class ExportWorkflow extends WorkflowEntrypoint<
  Env,
  ExportWorkflowParams
> {
  async run(event: WorkflowEvent<ExportWorkflowParams>, step: WorkflowStep) {
    const { taskId, postIds, status, locale: requestedLocale } = event.payload;
    const locale = requestedLocale ?? serverEnv(this.env).LOCALE;
    const r2Key = IMPORT_EXPORT_R2_KEYS.exportZip(taskId);
    let terminal: TaskProgress;
    try {
      // Only the serializable receipt crosses a Workflow checkpoint.
      const result = await step.do("build and upload native v2", async () => {
        const archive = await createNativeExport(this.env, { postIds, status });
        if (archive.postCount)
          await this.env.R2.put(r2Key, archive.bytes, {
            httpMetadata: { contentType: "application/zip" },
            customMetadata: { taskId },
          });
        return { postCount: archive.postCount, warnings: archive.warnings };
      });
      terminal = {
        status: "completed",
        total: result.postCount,
        completed: result.postCount,
        current: "",
        errors: [],
        warnings: result.postCount
          ? result.warnings
          : [m.import_export_export_warning_empty({}, { locale })],
        ...(result.postCount ? { downloadKey: r2Key } : {}),
      };
    } catch (error) {
      terminal = {
        status: "failed",
        total: 0,
        completed: 0,
        current: "",
        errors: [],
        warnings: [
          error instanceof Error
            ? error.message
            : m.import_export_common_unknown_error({}, { locale }),
        ],
      };
    }
    terminal.cleanup = { archiveKey: r2Key, state: "pending" };
    await step.do("commit terminal progress", () =>
      persistTaskProgress(this.env, taskId, "export", terminal),
    );
    if (terminal.status === "completed" && terminal.downloadKey)
      await step.sleepUntil(
        "cleanup delay",
        new Date(Date.now() + 24 * 60 * 60 * 1000),
      );
    await step.do("cleanup private export", () =>
      retryTaskOperation(() => this.env.R2.delete(r2Key)),
    );
    await step.do("record cleanup complete", () =>
      persistTaskProgress(this.env, taskId, "export", {
        ...terminal,
        cleanup: { archiveKey: r2Key, state: "completed" },
      }),
    );
  }
}
