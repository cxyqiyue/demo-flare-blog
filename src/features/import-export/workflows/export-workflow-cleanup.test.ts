import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTerminalTaskProgress } from "@/features/cache/task-progress-gc";
import * as TaskProgressRepo from "../data/task-progress.data";
import {
  IMPORT_EXPORT_R2_KEYS,
  TaskProgressSchema,
} from "../import-export.schema";

const { createNativeExport } = vi.hoisted(() => ({
  createNativeExport: vi.fn(),
}));
vi.mock("cloudflare:workers", () => ({
  env: {},
  WorkflowEntrypoint: class {},
}));
vi.mock("@/lib/env/server.env", () => ({ serverEnv: (env: Env) => env }));
vi.mock("@/features/import-export/utils/native-export", () => ({
  createNativeExport,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { ExportWorkflow } from "./export.workflow";

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 1, 12);
let storage: ReturnType<typeof createNodeD1>;

function durableStep() {
  const values = new Map<string, unknown>();
  const control = { pauseSleep: false };
  const deadlines = new Map<string, Date>();
  const sleepUntil = vi.fn(async (name: string, date: Date) => {
    if (!deadlines.has(name)) deadlines.set(name, date);
    if (control.pauseSleep) throw new Error("sleep pending");
  });
  return {
    values,
    control,
    deadlines,
    sleepUntil,
    step: {
      do: async (name: string, callback: () => Promise<unknown>) => {
        if (values.has(name)) return values.get(name);
        const value = await callback();
        values.set(name, structuredClone(value));
        return value;
      },
      sleepUntil,
    } as unknown as Parameters<ExportWorkflow["run"]>[1],
  };
}

function setup(taskId = "export-cleanup") {
  const objects = new Set<string>();
  const put = vi.fn(async (key: string) => {
    objects.add(key);
  });
  const remove = vi.fn(async (key: string) => {
    objects.delete(key);
  });
  const env = {
    DB: storage.binding,
    R2: { put, delete: remove },
  } as unknown as Env;
  const workflow = Object.assign(
    Object.create(ExportWorkflow.prototype) as ExportWorkflow,
    { env },
  );
  const event = {
    payload: { taskId, locale: "en" },
  } as Parameters<ExportWorkflow["run"]>[0];
  return {
    taskId,
    archiveKey: IMPORT_EXPORT_R2_KEYS.exportZip(taskId),
    objects,
    put,
    remove,
    env,
    workflow,
    event,
    ...durableStep(),
  };
}

async function progress(state: ReturnType<typeof setup>) {
  const row = await TaskProgressRepo.getTaskProgress(state.env, state.taskId);
  return row ? TaskProgressSchema.parse(JSON.parse(row.progressJson)) : null;
}
async function ageAndCollect(state: ReturnType<typeof setup>) {
  const old = Math.floor((NOW - 3 * DAY) / 1000);
  await storage.binding
    .prepare(
      "UPDATE task_progress SET created_at = ?, updated_at = ? WHERE task_id = ?",
    )
    .bind(old, old, state.taskId)
    .run();
  await cleanupTerminalTaskProgress(
    state.env,
    Math.floor((NOW - 2 * DAY) / 1000),
  );
  return progress(state);
}

beforeEach(() => {
  storage = createNodeD1();
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  createNativeExport.mockReset().mockResolvedValue({
    bytes: new Uint8Array([1]),
    postCount: 1,
    warnings: [],
  });
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
});

describe("export cleanup receipts produced by the workflow", () => {
  it.each([
    "nonempty",
    "empty",
    "failed",
  ] as const)("makes only proven-cleaned %s exports eligible for aged GC", async (kind) => {
    const state = setup(kind);
    if (kind === "empty")
      createNativeExport.mockResolvedValue({
        bytes: new Uint8Array(),
        postCount: 0,
        warnings: [],
      });
    if (kind === "failed")
      createNativeExport.mockRejectedValue(new Error("fixture export failure"));
    const saves = vi.spyOn(TaskProgressRepo, "saveTaskProgress");
    await state.workflow.run(state.event, state.step);
    const produced = saves.mock.calls.map((call) =>
      TaskProgressSchema.parse(JSON.parse(call[3])),
    );
    expect(produced).toHaveLength(2);
    expect(produced[0]).toMatchObject({
      status: kind === "failed" ? "failed" : "completed",
      cleanup: { archiveKey: state.archiveKey, state: "pending" },
    });
    expect(produced[1]).toMatchObject({
      ...produced[0],
      cleanup: { archiveKey: state.archiveKey, state: "completed" },
    });
    expect(state.remove).toHaveBeenCalledExactlyOnceWith(state.archiveKey);
    expect(state.objects.size).toBe(0);
    if (kind === "nonempty") {
      expect(state.put).toHaveBeenCalledTimes(1);
      expect(state.sleepUntil).toHaveBeenCalledExactlyOnceWith(
        "cleanup delay",
        new Date(NOW + DAY),
      );
      expect(state.sleepUntil.mock.invocationCallOrder[0]).toBeLessThan(
        state.remove.mock.invocationCallOrder[0],
      );
    } else {
      expect(state.put).not.toHaveBeenCalled();
      expect(state.sleepUntil).not.toHaveBeenCalled();
      expect(produced[0].downloadKey).toBeUndefined();
    }
    expect(await ageAndCollect(state)).toBeNull();
  });

  it("keeps the download and pending proof until the 24-hour delay is released", async () => {
    const state = setup();
    state.control.pauseSleep = true;
    await expect(state.workflow.run(state.event, state.step)).rejects.toThrow(
      "sleep pending",
    );
    expect(await progress(state)).toMatchObject({
      status: "completed",
      downloadKey: state.archiveKey,
      cleanup: { archiveKey: state.archiveKey, state: "pending" },
    });
    expect(state.objects.has(state.archiveKey)).toBe(true);
    expect(state.remove).not.toHaveBeenCalled();
    expect(await ageAndCollect(state)).not.toBeNull();
    state.control.pauseSleep = false;
    await state.workflow.run(state.event, state.step);
    expect(createNativeExport).toHaveBeenCalledTimes(1);
    expect(state.put).toHaveBeenCalledTimes(1);
    expect(await ageAndCollect(state)).toBeNull();
  });

  it.each([
    "retained",
    "unknown outcome",
  ] as const)("retains pending proof for a deletion failure with %s bytes, then replays cleanup", async (outcome) => {
    const state = setup();
    state.remove.mockImplementation(async (key) => {
      if (outcome === "unknown outcome") state.objects.delete(key);
      throw new Error("cleanup unavailable");
    });
    await expect(state.workflow.run(state.event, state.step)).rejects.toThrow(
      "cleanup unavailable",
    );
    expect(state.remove).toHaveBeenCalledTimes(3);
    expect(state.values.has("cleanup private export")).toBe(false);
    expect(state.values.has("record cleanup complete")).toBe(false);
    expect(await ageAndCollect(state)).toMatchObject({
      cleanup: { archiveKey: state.archiveKey, state: "pending" },
    });
    state.remove.mockImplementation(async (key) => {
      state.objects.delete(key);
    });
    await state.workflow.run(state.event, state.step);
    expect(createNativeExport).toHaveBeenCalledTimes(1);
    expect(state.put).toHaveBeenCalledTimes(1);
    expect(await ageAndCollect(state)).toBeNull();
  });

  it("replays only the completion write after its retries fail, without rebuilding or deleting twice", async () => {
    const state = setup();
    const save = TaskProgressRepo.saveTaskProgress;
    let failCompletion = true;
    const writes = vi
      .spyOn(TaskProgressRepo, "saveTaskProgress")
      .mockImplementation(async (...args) => {
        const receipt = TaskProgressSchema.parse(JSON.parse(args[3]));
        if (receipt.cleanup?.state === "completed" && failCompletion)
          throw new Error("completion unavailable");
        await save(...args);
      });
    await expect(state.workflow.run(state.event, state.step)).rejects.toThrow(
      "completion unavailable",
    );
    expect(writes).toHaveBeenCalledTimes(4);
    expect(state.values.has("cleanup private export")).toBe(true);
    expect(state.values.has("record cleanup complete")).toBe(false);
    expect(state.objects.size).toBe(0);
    expect(await ageAndCollect(state)).toMatchObject({
      cleanup: { state: "pending" },
    });
    failCompletion = false;
    await state.workflow.run(state.event, state.step);
    expect(state.remove).toHaveBeenCalledTimes(1);
    expect(createNativeExport).toHaveBeenCalledTimes(1);
    expect(await ageAndCollect(state)).toBeNull();
  });

  it("does not remove the archive when the terminal progress write fails", async () => {
    const state = setup();
    const saves = vi
      .spyOn(TaskProgressRepo, "saveTaskProgress")
      .mockRejectedValue(new Error("terminal unavailable"));
    await expect(state.workflow.run(state.event, state.step)).rejects.toThrow(
      "terminal unavailable",
    );
    expect(saves).toHaveBeenCalledTimes(3);
    expect(state.objects.has(state.archiveKey)).toBe(true);
    expect(state.remove).not.toHaveBeenCalled();
    saves.mockRestore();
    await state.workflow.run(state.event, state.step);
    expect(createNativeExport).toHaveBeenCalledTimes(1);
    expect(state.put).toHaveBeenCalledTimes(1);
    expect(await ageAndCollect(state)).toBeNull();
  });
});
