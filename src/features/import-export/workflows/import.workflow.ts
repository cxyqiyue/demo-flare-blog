import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import { WorkflowEntrypoint } from "cloudflare:workers";
import { serverEnv } from "@/lib/env/server.env";
import { m } from "@/paraglide/messages";
import { cleanupIncompleteImports } from "../data/native-import.data";
import type { ImportReport, TaskProgress } from "../import-export.schema";
import { IMPORT_EXPORT_R2_KEYS } from "../import-export.schema";
import { ImportValidationError } from "../native-archive.schema";
import { readBoundedBody } from "../utils/native-export";
import {
  claimImportStartup,
  persistTaskProgress,
  retryTaskOperation,
} from "../utils/task-lifecycle";
import {
  ArchiveValidationError,
  assertCompressedSize,
  parseZip,
  ZIP_BUDGET,
} from "../utils/zip";
import {
  enumerateMarkdownPosts,
  enumerateNativePosts,
  importSinglePost,
} from "./import-helpers";

export class ImportWorkflow extends WorkflowEntrypoint<
  Env,
  ImportWorkflowParams
> {
  async run(event: WorkflowEvent<ImportWorkflowParams>, step: WorkflowStep) {
    const { taskId, r2Key, mode, locale: requestedLocale } = event.payload;
    const locale = requestedLocale ?? serverEnv(this.env).LOCALE;
    if (r2Key !== IMPORT_EXPORT_R2_KEYS.importZip(taskId))
      throw new ImportValidationError(
        "Import archive is not owned by this task",
      );
    if (
      !(await step.do("claim import startup", () =>
        claimImportStartup(this.env, taskId),
      ))
    )
      return;
    const report: ImportReport = { succeeded: [], failed: [], warnings: [] };
    let terminal: TaskProgress;
    try {
      const entries = await step.do("enumerate posts", async () => {
        const files = await this.fetchZipFiles(r2Key, locale);
        return mode === "native"
          ? enumerateNativePosts(files)
          : enumerateMarkdownPosts(files);
      });
      for (let index = 0; index < entries.length; index++) {
        const entry = entries[index];
        const delta = await step.do(`import post ${index + 1}`, async () => {
          try {
            const files = await this.fetchZipFiles(r2Key, locale);
            return {
              result: await importSinglePost(
                this.env,
                files,
                entry,
                mode,
                locale,
                taskId,
              ),
            };
          } catch (error) {
            // Only deterministic archive validation is a per-Post failure.
            // Storage/database failures escape the callback for durable retries.
            if (
              !(error instanceof ImportValidationError) &&
              !(error instanceof ArchiveValidationError)
            )
              throw error;
            return {
              failure: {
                title: entry.title || entry.dir,
                reason: error.message,
              },
            };
          }
        });
        if (delta.failure) report.failed.push(delta.failure);
        if (delta.result) {
          const result = delta.result;
          if (result.skipped)
            report.warnings.push(
              m.import_export_import_warning_slug_skipped(
                { title: result.title },
                { locale },
              ),
            );
          else
            report.succeeded.push({ title: result.title, slug: result.slug });
          report.warnings.push(...result.warnings);
        }
        await step.do(`save progress ${index + 1}`, () =>
          persistTaskProgress(this.env, taskId, "import", {
            status: "processing",
            total: entries.length,
            completed: index + 1,
            current: entry.title || entry.dir,
            errors: report.failed.map((failure) => ({
              post: failure.title,
              reason: failure.reason,
            })),
            warnings: report.warnings,
          }),
        );
      }
      terminal = {
        status: "completed",
        total: entries.length,
        completed: entries.length,
        current: "",
        errors: report.failed.map((failure) => ({
          post: failure.title,
          reason: failure.reason,
        })),
        warnings: entries.length
          ? report.warnings
          : [m.import_export_import_warning_empty({}, { locale })],
        report,
      };
    } catch (error) {
      terminal = {
        status: "failed",
        total: report.succeeded.length + report.failed.length,
        completed: report.succeeded.length,
        current: "",
        errors: report.failed.map((failure) => ({
          post: failure.title,
          reason: failure.reason,
        })),
        warnings: [
          ...report.warnings,
          error instanceof Error
            ? error.message
            : m.import_export_common_unknown_error({}, { locale }),
        ],
        report,
      };
    }
    // A failed terminal write must fail its own durable step, never turn success
    // into a cached failure or delete the only replayable source archive.
    terminal.cleanup = { archiveKey: r2Key, state: "pending" };
    await step.do("commit terminal progress", () =>
      persistTaskProgress(this.env, taskId, "import", terminal),
    );
    await step.do("cleanup private import", async () => {
      await retryTaskOperation(() =>
        cleanupIncompleteImports(this.env, taskId),
      );
      await retryTaskOperation(() => this.env.R2.delete(r2Key));
    });
    await step.do("record cleanup complete", () =>
      persistTaskProgress(this.env, taskId, "import", {
        ...terminal,
        cleanup: { archiveKey: r2Key, state: "completed" },
      }),
    );
  }

  private async fetchZipFiles(key: string, locale: "zh" | "en") {
    const object = await this.env.R2.get(key);
    if (!object)
      throw new ImportValidationError(
        m.import_export_import_error_zip_missing({}, { locale }),
      );
    assertCompressedSize(object.size);
    return parseZip(
      await readBoundedBody(object.body, ZIP_BUDGET.compressedBytes),
    );
  }
}
