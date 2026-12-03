import { beforeEach, describe, expect, it, vi } from "vitest";
import { IMPORT_EXPORT_R2_KEYS } from "../import-export.schema";
import { buildZip } from "../utils/zip";

const {
  saveTaskProgress,
  getTaskProgress,
  compareAndSetTaskProgress,
  cleanupIncompleteImports,
  createNativeExport,
} = vi.hoisted(() => ({
  saveTaskProgress: vi.fn(),
  getTaskProgress: vi.fn(),
  compareAndSetTaskProgress: vi.fn(),
  cleanupIncompleteImports: vi.fn(),
  createNativeExport: vi.fn(),
}));
vi.mock("cloudflare:workers", () => ({
  env: {},
  WorkflowEntrypoint: class {},
}));
vi.mock("@/features/import-export/data/task-progress.data", () => ({
  saveTaskProgress,
  getTaskProgress,
  compareAndSetTaskProgress,
}));
vi.mock("@/features/import-export/data/native-import.data", () => ({
  cleanupIncompleteImports,
}));
vi.mock("@/features/import-export/utils/native-export", async (load) => ({
  ...(await load<typeof import("../utils/native-export")>()),
  createNativeExport,
}));
vi.mock("@/features/import-export/workflows/import-helpers", () => ({
  enumerateNativePosts: () => [],
  enumerateMarkdownPosts: () => [],
  importSinglePost: vi.fn(),
}));

import { ExportWorkflow } from "./export.workflow";
import { ImportWorkflow } from "./import.workflow";

type Step = Parameters<ImportWorkflow["run"]>[1];
function durableStep() {
  const values = new Map<string, unknown>();
  return {
    values,
    step: {
      do: async (name: string, callback: () => Promise<unknown>) => {
        if (values.has(name)) return values.get(name);
        const value = await callback();
        values.set(name, value);
        return value;
      },
      sleepUntil: vi.fn(),
    } as unknown as Step,
  };
}
function setup(mode: "native" | "markdown" = "native") {
  const taskId = "empty-task";
  const r2Key = IMPORT_EXPORT_R2_KEYS.importZip(taskId);
  const zip = buildZip({});
  const env = {
    R2: {
      get: vi.fn(async () => ({
        size: zip.length,
        body: new Blob([Uint8Array.from(zip).buffer]).stream(),
      })),
      put: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
    },
  };
  const workflow = Object.assign(
    Object.create(ImportWorkflow.prototype) as ImportWorkflow,
    { env },
  );
  const event = {
    payload: { taskId, r2Key, mode, locale: "en" },
  } as Parameters<ImportWorkflow["run"]>[0];
  return { taskId, r2Key, env, workflow, event, ...durableStep() };
}

beforeEach(() => {
  saveTaskProgress.mockReset().mockResolvedValue(undefined);
  getTaskProgress.mockReset().mockResolvedValue({
    type: "import",
    progressJson: JSON.stringify({
      status: "pending",
      total: 0,
      completed: 0,
      current: "",
      errors: [],
      warnings: [],
    }),
  });
  compareAndSetTaskProgress.mockReset().mockResolvedValue(true);
  cleanupIncompleteImports.mockReset().mockResolvedValue(undefined);
  createNativeExport.mockReset().mockResolvedValue({
    bytes: new Uint8Array([1]),
    postCount: 1,
    warnings: [],
  });
});

describe("durable terminal progress and owned archive cleanup", () => {
  it("does not revive a terminal startup when a late instance begins", async () => {
    const state = setup();
    getTaskProgress.mockResolvedValueOnce({
      type: "import",
      progressJson: JSON.stringify({
        status: "failed",
        total: 0,
        completed: 0,
        current: "",
        errors: [],
        warnings: ["reconciled"],
      }),
    });
    await state.workflow.run(state.event, state.step);
    expect(state.env.R2.get).not.toHaveBeenCalled();
    expect(saveTaskProgress).not.toHaveBeenCalled();
    expect(cleanupIncompleteImports).not.toHaveBeenCalled();
  });
  it.each([
    "native",
    "markdown",
  ] as const)("commits empty %s terminal before retrying cleanup", async (mode) => {
    const state = setup(mode);
    state.env.R2.delete.mockRejectedValueOnce(new Error("R2 transient"));
    await state.workflow.run(state.event, state.step);
    expect(state.env.R2.delete).toHaveBeenCalledTimes(2);
    expect(saveTaskProgress.mock.invocationCallOrder[0]).toBeLessThan(
      state.env.R2.delete.mock.invocationCallOrder[0],
    );
    const progress = JSON.parse(saveTaskProgress.mock.calls[0][3]);
    expect(progress).toMatchObject({
      status: "completed",
      total: 0,
      completed: 0,
      cleanup: { archiveKey: state.r2Key, state: "pending" },
    });
    expect(progress.warnings).toHaveLength(1);
    expect([...state.values.keys()]).toContain("cleanup private import");
  });
  it("keeps archive and retries the terminal step after all progress retries fail", async () => {
    const state = setup();
    saveTaskProgress.mockRejectedValue(new Error("D1 transient"));
    await expect(state.workflow.run(state.event, state.step)).rejects.toThrow(
      "D1 transient",
    );
    expect(saveTaskProgress).toHaveBeenCalledTimes(3);
    expect(state.env.R2.delete).not.toHaveBeenCalled();
    saveTaskProgress.mockResolvedValue(undefined);
    await state.workflow.run(state.event, state.step);
    expect(state.env.R2.get).toHaveBeenCalledTimes(1);
    expect(state.env.R2.delete).toHaveBeenCalledWith(state.r2Key);
    expect(JSON.parse(saveTaskProgress.mock.calls.at(-1)![3]).status).toBe(
      "completed",
    );
  });
  it("replays cleanup failure without rerunning data or overwriting terminal success", async () => {
    const state = setup();
    state.env.R2.delete.mockRejectedValue(new Error("R2 unavailable"));
    await expect(state.workflow.run(state.event, state.step)).rejects.toThrow(
      "R2 unavailable",
    );
    expect(state.env.R2.delete).toHaveBeenCalledTimes(3);
    state.env.R2.delete.mockResolvedValue(undefined);
    await state.workflow.run(state.event, state.step);
    expect(state.env.R2.get).toHaveBeenCalledTimes(1);
    expect(saveTaskProgress).toHaveBeenCalledTimes(2);
    expect(JSON.parse(saveTaskProgress.mock.calls[0][3]).status).toBe(
      "completed",
    );
  });
  it("never deletes a foreign archive key", async () => {
    const state = setup();
    const event = {
      ...state.event,
      payload: { ...state.event.payload, r2Key: "imports/other.zip" },
    };
    await expect(state.workflow.run(event, state.step)).rejects.toThrow(
      "owned",
    );
    expect(state.env.R2.delete).not.toHaveBeenCalled();
  });
  it("retains uploaded export through failed terminal progress and resumes that step", async () => {
    const state = setup();
    const workflow = Object.assign(
      Object.create(ExportWorkflow.prototype) as ExportWorkflow,
      { env: state.env },
    );
    const event = {
      payload: { taskId: state.taskId, locale: "en" },
    } as Parameters<ExportWorkflow["run"]>[0];
    saveTaskProgress.mockRejectedValue(new Error("D1 unavailable"));
    await expect(workflow.run(event, state.step)).rejects.toThrow(
      "D1 unavailable",
    );
    expect(state.env.R2.delete).not.toHaveBeenCalled();
    saveTaskProgress.mockResolvedValue(undefined);
    await workflow.run(event, state.step);
    expect(createNativeExport).toHaveBeenCalledTimes(1);
    expect(state.env.R2.put).toHaveBeenCalledTimes(1);
    expect(state.env.R2.delete).toHaveBeenCalledWith(
      IMPORT_EXPORT_R2_KEYS.exportZip(state.taskId),
    );
  });
});
