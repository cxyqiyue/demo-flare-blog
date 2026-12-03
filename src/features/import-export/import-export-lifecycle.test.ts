import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as TaskProgressRepo from "./data/task-progress.data";
import {
  IMPORT_EXPORT_R2_KEYS,
  type TaskProgress,
} from "./import-export.schema";
import {
  getImportProgress,
  startExport,
  startImport,
} from "./import-export.service";
import {
  claimImportStartup,
  IMPORT_STARTUP_STALE_MS,
} from "./utils/task-lifecycle";
import { buildZip, ZIP_BUDGET } from "./utils/zip";

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/lib/env/server.env", () => ({ serverEnv: (env: Env) => env }));
vi.mock("@/features/cache/cache.service", () => ({
  getRaw: vi.fn(async () => null),
}));
vi.mock("@/paraglide/runtime", () => ({
  getLocale: () => "en",
  experimentalStaticLocale: undefined,
}));
vi.mock("@/features/media/service/link-access.service", () => ({
  resolveProxiedMedia: vi.fn(),
}));
let storage: ReturnType<typeof createNodeD1>;
let context: BaseContext;
let objects: Map<string, Uint8Array>;
const file = () => new File(["---\ntitle: Test\n---\nBody"], "post.md");
async function receipt() {
  const row = await storage.binding
    .prepare(
      "SELECT task_id, progress_json FROM task_progress WHERE type IN ('import', 'export')",
    )
    .first<{ task_id: string; progress_json: string }>();
  return row
    ? { taskId: row.task_id, progress: JSON.parse(row.progress_json) }
    : null;
}
beforeEach(() => {
  storage = createNodeD1();
  objects = new Map();
  context = {
    env: {
      DB: storage.binding,
      LOCALE: "en",
      R2: {
        put: vi.fn(async (key: string, bytes: Uint8Array) => {
          objects.set(key, bytes);
        }),
        delete: vi.fn(async (key: string) => {
          objects.delete(key);
        }),
      },
      IMPORT_WORKFLOW: {
        create: vi.fn(async () => ({})),
        get: vi.fn(async () => {
          throw new Error("instance.not_found");
        }),
      },
      EXPORT_WORKFLOW: { create: vi.fn(async () => ({})) },
    },
  } as unknown as BaseContext;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
});

async function seedStartup(overrides: Partial<TaskProgress> = {}) {
  const taskId = "startup-task";
  const archiveKey = IMPORT_EXPORT_R2_KEYS.importZip(taskId);
  const progress: TaskProgress = {
    status: "pending",
    total: 0,
    completed: 0,
    current: "starting",
    errors: [],
    warnings: [],
    startup: {
      workflowId: taskId,
      startedAt: Date.now() - IMPORT_STARTUP_STALE_MS - 1,
      phase: "dispatching",
    },
    cleanup: { archiveKey, state: "pending" },
    ...overrides,
  };
  await TaskProgressRepo.saveTaskProgress(
    context.env,
    taskId,
    "import",
    JSON.stringify(progress),
  );
  objects.set(archiveKey, new Uint8Array([1]));
  return { taskId, archiveKey, progress };
}
function instance(status: InstanceStatus["status"]) {
  return {
    status: vi.fn(async () => ({ status })),
  } as unknown as WorkflowInstance;
}

describe("stale import startup reconciliation", () => {
  it.each([
    "upload",
    "create",
  ] as const)("recovers after %s failure plus all terminal D1 attempts fail", async (kind) => {
    if (kind === "upload")
      vi.mocked(context.env.R2.put).mockImplementationOnce(
        async (key, bytes) => {
          if (bytes instanceof Uint8Array) objects.set(key, bytes);
          throw new Error("upload lost");
        },
      );
    else
      vi.mocked(context.env.IMPORT_WORKFLOW.create).mockRejectedValueOnce(
        new Error("create failed"),
      );
    const compare = TaskProgressRepo.compareAndSetTaskProgress;
    const failed = vi
      .spyOn(TaskProgressRepo, "compareAndSetTaskProgress")
      .mockImplementation(async (...args) => {
        if (JSON.parse(args[4]).status === "failed")
          throw new Error("D1 terminal down");
        return compare(...args);
      });
    await expect(startImport(context, [file()])).rejects.toThrow(
      "D1 terminal down",
    );
    const saved = (await receipt())!;
    expect(saved.progress.status).toBe("pending");
    expect(objects.size).toBe(1);
    failed.mockRestore();
    vi.spyOn(Date, "now").mockReturnValue(
      saved.progress.startup.startedAt + IMPORT_STARTUP_STALE_MS + 1,
    );
    const progress = await getImportProgress(context, saved.taskId);
    expect(progress).toMatchObject({
      data: { status: "failed", cleanup: { state: "completed" } },
    });
    expect(objects.size).toBe(0);
    expect((await receipt())?.progress.warnings).toEqual([
      "Import startup recovery: workflow missing",
    ]);
  });
  it("renews cleanup when a slow upload completes after its startup was reconciled", async () => {
    const originalPut = vi.mocked(context.env.R2.put).getMockImplementation()!;
    vi.mocked(context.env.R2.put).mockImplementationOnce(
      async (key, bytes, options) => {
        const saved = (await receipt())!;
        vi.spyOn(Date, "now").mockReturnValue(
          saved.progress.startup.startedAt + IMPORT_STARTUP_STALE_MS + 1,
        );
        await getImportProgress(context, saved.taskId);
        expect((await receipt())?.progress.cleanup.state).toBe("completed");
        const uploaded = await originalPut(key, bytes, options);
        vi.mocked(context.env.R2.delete)
          .mockRejectedValueOnce(new Error("late cleanup 1"))
          .mockRejectedValueOnce(new Error("late cleanup 2"))
          .mockRejectedValueOnce(new Error("late cleanup 3"));
        return uploaded;
      },
    );
    expect(await startImport(context, [file()])).toMatchObject({
      error: { reason: "WORKFLOW_CREATE_FAILED" },
    });
    const saved = (await receipt())!;
    expect(saved.progress).toMatchObject({
      status: "failed",
      cleanup: { state: "pending" },
    });
    expect(objects.size).toBe(1);
    expect(context.env.IMPORT_WORKFLOW.create).not.toHaveBeenCalled();
    await getImportProgress(context, saved.taskId);
    expect(objects.size).toBe(0);
    expect((await receipt())?.progress.cleanup.state).toBe("completed");
  });
  it("does not query or clean a fresh startup", async () => {
    const state = await seedStartup({
      startup: {
        workflowId: "startup-task",
        startedAt: Date.now(),
        phase: "dispatching",
      },
    });
    await getImportProgress(context, state.taskId);
    expect(context.env.IMPORT_WORKFLOW.get).not.toHaveBeenCalled();
    expect(objects.size).toBe(1);
  });
  it.each([
    "queued",
    "running",
    "paused",
    "waiting",
    "unknown",
  ] as const)("retains stale %s instances", async (status) => {
    const state = await seedStartup();
    vi.mocked(context.env.IMPORT_WORKFLOW.get).mockResolvedValueOnce(
      instance(status),
    );
    await getImportProgress(context, state.taskId);
    expect((await receipt())?.progress.status).toBe("pending");
    expect(context.env.R2.delete).not.toHaveBeenCalled();
    expect(objects.size).toBe(1);
  });
  it.each([
    "errored",
    "terminated",
    "complete",
  ] as const)("reconciles terminal platform state %s", async (status) => {
    const state = await seedStartup();
    vi.mocked(context.env.IMPORT_WORKFLOW.get).mockResolvedValueOnce(
      instance(status),
    );
    await getImportProgress(context, state.taskId);
    expect((await receipt())?.progress).toMatchObject({
      status: "failed",
      cleanup: { state: "completed" },
    });
    expect(objects.size).toBe(0);
  });
  it("preserves an unknown status-query outcome and legacy receipts", async () => {
    const state = await seedStartup();
    vi.mocked(context.env.IMPORT_WORKFLOW.get).mockRejectedValueOnce(
      new Error("HTTP 404 or gateway timeout"),
    );
    await getImportProgress(context, state.taskId);
    expect((await receipt())?.progress.status).toBe("pending");
    await TaskProgressRepo.saveTaskProgress(
      context.env,
      state.taskId,
      "import",
      JSON.stringify({ ...state.progress, startup: undefined }),
    );
    vi.mocked(context.env.IMPORT_WORKFLOW.get).mockClear();
    await getImportProgress(context, state.taskId);
    expect(context.env.IMPORT_WORKFLOW.get).not.toHaveBeenCalled();
    expect(objects.size).toBe(1);
  });
  it("does not overwrite a concurrent workflow claim or remove its source", async () => {
    const state = await seedStartup();
    const compare = TaskProgressRepo.compareAndSetTaskProgress;
    vi.spyOn(
      TaskProgressRepo,
      "compareAndSetTaskProgress",
    ).mockImplementationOnce(async (...args) => {
      await compare(
        args[0],
        args[1],
        args[2],
        args[3],
        JSON.stringify({
          ...state.progress,
          status: "processing",
          startup: undefined,
        }),
      );
      return false;
    });
    await getImportProgress(context, state.taskId);
    expect((await receipt())?.progress.status).toBe("processing");
    expect(objects.size).toBe(1);
    expect(context.env.R2.delete).not.toHaveBeenCalled();
  });
  it("uses the task instance ID and retains source after unknown create acknowledgement", async () => {
    vi.mocked(context.env.IMPORT_WORKFLOW.create).mockRejectedValueOnce(
      new Error("create response lost"),
    );
    vi.mocked(context.env.IMPORT_WORKFLOW.get).mockResolvedValueOnce(
      instance("queued"),
    );
    const result = await startImport(context, [file()]);
    const saved = (await receipt())!;
    expect(result).toMatchObject({ data: { taskId: saved.taskId } });
    expect(context.env.IMPORT_WORKFLOW.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: saved.taskId }),
    );
    expect(context.env.IMPORT_WORKFLOW.create).toHaveBeenCalledTimes(1);
    expect(objects.size).toBe(1);
  });
  it("claims startup idempotently after a CAS acknowledgement is lost, and refuses terminal revival", async () => {
    const state = await seedStartup();
    const compare = TaskProgressRepo.compareAndSetTaskProgress;
    vi.spyOn(
      TaskProgressRepo,
      "compareAndSetTaskProgress",
    ).mockImplementationOnce(async (...args) => {
      await compare(...args);
      throw new Error("CAS response lost");
    });
    expect(await claimImportStartup(context.env, state.taskId)).toBe(true);
    expect((await receipt())?.progress.status).toBe("processing");
    await TaskProgressRepo.saveTaskProgress(
      context.env,
      state.taskId,
      "import",
      JSON.stringify({ ...state.progress, status: "failed" }),
    );
    expect(await claimImportStartup(context.env, state.taskId)).toBe(false);
  });
});

describe("import/export startup durability", () => {
  it("persists ownership before a partial upload and retains failed diagnostics after retried cleanup", async () => {
    vi.mocked(context.env.R2.put).mockImplementationOnce(async (key, bytes) => {
      const pending = await receipt();
      expect(pending?.progress).toMatchObject({
        status: "pending",
        cleanup: { archiveKey: key, state: "pending" },
      });
      if (!(bytes instanceof Uint8Array))
        throw new Error("Unexpected test upload body");
      objects.set(key, bytes);
      throw new Error("upload interrupted");
    });
    vi.mocked(context.env.R2.delete).mockRejectedValueOnce(
      new Error("delete transient"),
    );
    expect(await startImport(context, [file()])).toMatchObject({
      error: { reason: "UPLOAD_FAILED" },
    });
    expect((await receipt())?.progress).toMatchObject({
      status: "failed",
      cleanup: { state: "completed" },
      warnings: ["upload interrupted"],
    });
    expect(objects.size).toBe(0);
    expect(context.env.R2.delete).toHaveBeenCalledTimes(2);
    expect(context.env.IMPORT_WORKFLOW.create).not.toHaveBeenCalled();
  });
  it("replays failed startup cleanup from the durable terminal receipt on later polling", async () => {
    vi.mocked(context.env.IMPORT_WORKFLOW.create).mockRejectedValueOnce(
      new Error("create unavailable"),
    );
    const remove = vi.mocked(context.env.R2.delete);
    remove
      .mockRejectedValueOnce(new Error("delete 1"))
      .mockRejectedValueOnce(new Error("delete 2"))
      .mockRejectedValueOnce(new Error("delete 3"));
    expect(await startImport(context, [file()])).toMatchObject({
      error: { reason: "WORKFLOW_CREATE_FAILED" },
    });
    const saved = (await receipt())!;
    expect(saved.progress).toMatchObject({
      status: "failed",
      cleanup: { state: "pending" },
    });
    expect(objects.size).toBe(1);
    await getImportProgress(context, saved.taskId);
    expect(objects.size).toBe(0);
    expect((await receipt())?.progress.cleanup.state).toBe("completed");
    await getImportProgress(context, saved.taskId);
    expect(remove).toHaveBeenCalledTimes(4);
  });
  it("does not upload without a durable ownership receipt when progress writes fail", async () => {
    vi.spyOn(TaskProgressRepo, "saveTaskProgress").mockRejectedValue(
      new Error("D1 down"),
    );
    await expect(startImport(context, [file()])).rejects.toThrow("D1 down");
    expect(TaskProgressRepo.saveTaskProgress).toHaveBeenCalledTimes(3);
    expect(context.env.R2.put).not.toHaveBeenCalled();
  });
  it("retains export startup failure and retries its terminal progress commit", async () => {
    vi.mocked(context.env.EXPORT_WORKFLOW.create).mockRejectedValueOnce(
      new Error("create unavailable"),
    );
    const save = TaskProgressRepo.saveTaskProgress;
    let failures = 0;
    vi.spyOn(TaskProgressRepo, "saveTaskProgress").mockImplementation(
      async (...args) => {
        if (JSON.parse(args[3]).status === "failed" && failures++ < 2)
          throw new Error("transient D1");
        return save(...args);
      },
    );
    expect(await startExport(context, {})).toMatchObject({
      error: { reason: "WORKFLOW_CREATE_FAILED" },
    });
    expect((await receipt())?.progress).toMatchObject({
      status: "failed",
      warnings: ["create unavailable"],
    });
    expect(failures).toBe(3);
  });
  it.each([
    "aggregate",
    "entry",
    "duplicate",
    "path",
    "count",
  ])("rejects %s budget before any source bytes or business writes", async (kind) => {
    const read = vi.fn(async () => new ArrayBuffer(0));
    const source = (name: string, size: number) =>
      ({ name, size, arrayBuffer: read }) as unknown as File;
    const files =
      kind === "aggregate"
        ? Array.from({ length: 4 }, (_, i) =>
            source(`${i}.md`, 9 * 1024 * 1024),
          )
        : kind === "entry"
          ? [source("large.md", ZIP_BUDGET.entryBytes + 1)]
          : kind === "duplicate"
            ? [source("same.md", 0), source("same.md", 0)]
            : kind === "path"
              ? [source("../escape.md", 0)]
              : Array.from({ length: ZIP_BUDGET.entries + 1 }, (_, i) =>
                  source(`${i}.md`, 0),
                );
    expect(await startImport(context, files)).toMatchObject({
      error: { reason: "UPLOAD_FAILED" },
    });
    expect(read).not.toHaveBeenCalled();
    expect(context.env.R2.put).not.toHaveBeenCalled();
    expect(await receipt()).toBeNull();
  });
  it("rejects unsupported native manifests before storing a private archive", async () => {
    const bytes = buildZip({
      "manifest.json": JSON.stringify({ version: "99.0" }),
    });
    expect(
      await startImport(context, [
        new File([Uint8Array.from(bytes).buffer], "backup.zip"),
      ]),
    ).toMatchObject({ error: { reason: "UPLOAD_FAILED" } });
    expect(context.env.R2.put).not.toHaveBeenCalled();
    expect(await receipt()).toBeNull();
  });
});
