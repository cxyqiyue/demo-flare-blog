import { beforeEach, describe, expect, it, vi } from "vitest";

const { saveTaskProgress } = vi.hoisted(() => ({
  saveTaskProgress: vi.fn(),
}));

vi.mock("cloudflare:workers", () => ({
  env: {},
  WorkflowEntrypoint: class {},
}));
vi.mock("@/features/import-export/data/task-progress.data", () => ({
  saveTaskProgress,
}));
vi.mock("@/features/import-export/utils/zip", () => ({
  parseZip: () => ({}),
}));
vi.mock("@/features/import-export/workflows/import-helpers", () => ({
  enumerateNativePosts: () => [],
  enumerateMarkdownPosts: () => [],
  importSinglePost: vi.fn(),
}));

import { ImportWorkflow } from "./import.workflow";

type ImportEvent = Parameters<ImportWorkflow["run"]>[0];
type ImportStep = Parameters<ImportWorkflow["run"]>[1];

describe("empty import archive finalization", () => {
  beforeEach(() => {
    saveTaskProgress.mockReset().mockResolvedValue(undefined);
  });

  for (const mode of ["native", "markdown"] as const) {
    it.each([
      false,
      true,
    ])(`finalizes an empty ${mode} archive when cleanup fails=%s`, async (cleanupFails) => {
      const r2Key = "imports/empty-archive.zip";
      const deleteArchive = vi.fn().mockResolvedValue(undefined);
      if (cleanupFails) {
        deleteArchive.mockRejectedValueOnce(new Error("R2 unavailable"));
      }
      const workflow = Object.assign(
        Object.create(ImportWorkflow.prototype) as ImportWorkflow,
        {
          env: {
            R2: {
              get: vi.fn().mockResolvedValue({
                arrayBuffer: async () => new ArrayBuffer(0),
              }),
              delete: deleteArchive,
            },
          },
        },
      );
      const stepNames: string[] = [];
      const step = {
        do: async (name: string, callback: () => Promise<unknown>) => {
          stepNames.push(name);
          return callback();
        },
      } as unknown as ImportStep;
      const event = {
        payload: { taskId: "empty-task", r2Key, mode, locale: "en" },
      } as ImportEvent;

      await workflow.run(event, step);

      expect(stepNames).toEqual(["enumerate posts", "finalize"]);
      expect(deleteArchive).toHaveBeenCalledExactlyOnceWith(r2Key);
      expect(saveTaskProgress).toHaveBeenCalledTimes(1);
      const savedProgress = JSON.parse(saveTaskProgress.mock.calls[0][3]);
      expect(savedProgress).toMatchObject({
        status: "completed",
        total: 0,
        completed: 0,
        current: "",
        errors: [],
        report: { succeeded: [], failed: [], warnings: [] },
      });
      expect(savedProgress.warnings).toHaveLength(1);
      expect(savedProgress.warnings[0]).toBeTruthy();
    });
  }
});
