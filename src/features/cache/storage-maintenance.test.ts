import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTaskProgress } from "@/features/import-export/data/task-progress.data";
import { getImportProgress } from "@/features/import-export/import-export.service";
import { cleanupStorageFallbackTables } from "./storage-maintenance";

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
let env: Env;
let now: number;
const DAY = 86400000;
const checkpointKey = (taskId: string, entryId = "entry") =>
  `restore:${JSON.stringify([taskId, entryId])}`;
const commentKey = (taskId: string) =>
  `restore-comment:${JSON.stringify([taskId, "entry", 1])}`;
const progress = (
  taskId: string,
  status = "failed",
  cleanup = "completed",
) => ({
  status,
  total: 0,
  completed: 0,
  current: "",
  errors: [],
  warnings: [],
  cleanup: { archiveKey: `imports/${taskId}.zip`, state: cleanup },
});
const checkpoint = (taskId: string, phase = "completed") => ({
  phase,
  taskId,
  entryId: "entry",
  saveToken: "reservation-token",
  checkpointToken: "receipt-token",
  postId: 42,
  slug: "reserved-post",
  title: "Reserved Post",
  warnings: [],
  expectedContent: null,
  expectedPublic: null,
  authorId: null,
  mediaKeys: [] as string[],
  expectedMetadata: {},
});
async function put(
  taskId: string,
  type: string,
  value: unknown,
  updated = now - 3 * DAY,
) {
  await storage.binding
    .prepare(
      "INSERT INTO task_progress(task_id, type, progress_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(
      taskId,
      type,
      typeof value === "string" ? value : JSON.stringify(value),
      Math.floor(updated / 1000),
      Math.floor(updated / 1000),
    )
    .run();
}
async function rows() {
  return (
    await storage.binding
      .prepare("SELECT * FROM task_progress ORDER BY task_id")
      .all()
  ).results;
}
async function family(taskId: string, phase = "completed") {
  await put(taskId, "import", progress(taskId));
  await put(
    checkpointKey(taskId),
    "import-checkpoint",
    checkpoint(taskId, phase),
  );
}
beforeEach(() => {
  storage = createNodeD1();
  now = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  env = { DB: storage.binding } as Env;
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
});

describe("task progress GC only after the whole recovery family is safe", () => {
  it("preserves old failed cleanup receipts so later polling can finish cleanup before GC", async () => {
    const taskId = "recover-later";
    await put(taskId, "import", progress(taskId, "failed", "pending"));
    const objects = new Set([`imports/${taskId}.zip`]);
    const remove = vi.fn(async (key: string) => {
      objects.delete(key);
    });
    env = { ...env, R2: { delete: remove } } as unknown as Env;
    const before = await rows();
    await cleanupStorageFallbackTables(env);
    expect(await rows()).toEqual(before);
    expect(objects.size).toBe(1);
    expect(remove).not.toHaveBeenCalled();

    expect(
      await getImportProgress({ env } as BaseContext, taskId),
    ).toMatchObject({
      data: { status: "failed", cleanup: { state: "completed" } },
      error: null,
    });
    expect(objects.size).toBe(0);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(await getTaskProgress(env, taskId)).not.toBeNull();
    await cleanupStorageFallbackTables(env);
    expect(await getTaskProgress(env, taskId)).not.toBeNull();
    now += 3 * DAY;
    await cleanupStorageFallbackTables(env);
    expect(await getTaskProgress(env, taskId)).toBeNull();
  });

  it.each([
    ["pending", progress("blocked", "pending")],
    ["processing", progress("blocked", "processing")],
    ["cleanup pending", progress("blocked", "completed", "pending")],
    ["cleanup unknown", progress("blocked", "failed", "unknown")],
    [
      "no cleanup receipt",
      {
        status: "failed",
        total: 0,
        completed: 0,
        current: "",
        errors: [],
        warnings: [],
      },
    ],
    [
      "wrong archive owner",
      {
        ...progress("blocked"),
        cleanup: { archiveKey: "imports/another.zip", state: "completed" },
      },
    ],
    ["unknown status", progress("blocked", "unknown")],
    ["malformed JSON", "{bad json"],
    [
      "incomplete shape",
      { status: "completed", cleanup: { state: "completed" } },
    ],
  ])("retains parent and terminal children for %s", async (_name, value) => {
    await put("blocked", "import", value);
    await put(
      checkpointKey("blocked"),
      "import-checkpoint",
      checkpoint("blocked"),
    );
    const before = await rows();
    await cleanupStorageFallbackTables(env);
    expect(await rows()).toEqual(before);
  });

  it.each([
    "reserved",
    "committing",
    "unknown",
  ])("retains a terminal parent with an unresolved %s checkpoint", async (phase) => {
    await family("blocked-child", phase);
    const before = await rows();
    await cleanupStorageFallbackTables(env);
    expect(await rows()).toEqual(before);
  });

  it("retains corrupt, unknown, mismatched and freshly updated family members", async () => {
    for (const taskId of ["corrupt", "unknown", "mismatched", "fresh-child"]) {
      await put(taskId, "import", progress(taskId));
    }
    await put(checkpointKey("corrupt"), "import-checkpoint", "{broken");
    await put(
      checkpointKey("unknown"),
      "future-checkpoint",
      checkpoint("unknown"),
    );
    await put(
      checkpointKey("mismatched"),
      "import-checkpoint",
      checkpoint("some-other-owner"),
    );
    await put(
      checkpointKey("fresh-child"),
      "import-checkpoint",
      checkpoint("fresh-child"),
      now,
    );
    const before = await rows();
    await cleanupStorageFallbackTables(env);
    expect(await rows()).toEqual(before);
  });

  it("deletes only an aged terminal family and keeps orphan checkpoints and legacy export receipts", async () => {
    await family("safe");
    await put(commentKey("safe"), "import-comment", { id: 100 });
    await put(
      checkpointKey("orphan"),
      "import-checkpoint",
      checkpoint("orphan"),
    );
    await put("old-export", "export", {
      status: "completed",
      total: 1,
      completed: 1,
      current: "",
      errors: [],
      warnings: [],
      downloadKey: "exports/old-export.zip",
    });
    await put("unrecognized", "future-task", progress("unrecognized"));
    await put("recent-parent", "import", progress("recent-parent"), now);
    await cleanupStorageFallbackTables(env);
    expect((await rows()).map((row) => row.task_id)).toEqual(
      [
        "old-export",
        "recent-parent",
        checkpointKey("orphan"),
        "unrecognized",
      ].sort(),
    );
  });

  it("retains comment receipts without their completed checkpoint", async () => {
    await put("orphan-comment", "import", progress("orphan-comment"));
    await put(commentKey("orphan-comment"), "import-comment", { id: 100 });
    const before = await rows();
    await cleanupStorageFallbackTables(env);
    expect(await rows()).toEqual(before);
  });

  it("keeps rolled-back media cleanup until both the reservation and deletion are proven finished", async () => {
    const taskId = "rolled-back";
    const key = `restored/${taskId}/656e747279/blob.png`;
    await put(taskId, "import", progress(taskId));
    await put(checkpointKey(taskId), "import-checkpoint", {
      ...checkpoint(taskId, "rolled-back"),
      mediaKeys: [key],
    });
    await storage.binding
      .prepare(
        "INSERT INTO posts(id,title,slug,save_token) VALUES (42,'Reservation','reserved-post','reservation-token')",
      )
      .run();
    await storage.binding
      .prepare(
        "INSERT INTO media_deletion_ledger(provider,key,object_key,url,state) VALUES ('r2',?,?,?,'pending')",
      )
      .bind(key, key, `/images/${key}`)
      .run();
    const before = await rows();
    await cleanupStorageFallbackTables(env);
    expect(await rows()).toEqual(before);
    await storage.binding.prepare("DELETE FROM posts WHERE id=42").run();
    await cleanupStorageFallbackTables(env);
    expect(await rows()).toEqual(before);
    await storage.binding
      .prepare("UPDATE media_deletion_ledger SET state='done' WHERE key=?")
      .bind(key)
      .run();
    await cleanupStorageFallbackTables(env);
    expect(await rows()).toEqual([]);
    expect(
      await storage.binding
        .prepare("SELECT state FROM media_deletion_ledger WHERE key=?")
        .bind(key)
        .first("state"),
    ).toBe("done");
  });

  it.each([
    "parent",
    "child",
    "new child",
  ])("rechecks the family atomically when %s changes after inspection", async (change) => {
    const taskId = "racing";
    await family(taskId);
    let intercepted = false;
    const binding = storage.binding;
    const racing = {
      prepare: (query: string) => {
        const statement = binding.prepare(query);
        if (!query.startsWith("WITH eligible")) return statement;
        return {
          bind: (...values: unknown[]) => {
            const bound = statement.bind(...values);
            return {
              run: async () => {
                if (!intercepted) {
                  intercepted = true;
                  if (change === "new child") {
                    await put(
                      checkpointKey(taskId, "late"),
                      "import-checkpoint",
                      {
                        ...checkpoint(taskId, "reserved"),
                        entryId: "late",
                      },
                    );
                  } else {
                    await binding
                      .prepare(
                        "UPDATE task_progress SET progress_json=? WHERE task_id=?",
                      )
                      .bind(
                        JSON.stringify(
                          change === "parent"
                            ? progress(taskId, "failed", "pending")
                            : checkpoint(taskId, "reserved"),
                        ),
                        change === "parent" ? taskId : checkpointKey(taskId),
                      )
                      .run();
                  }
                }
                return bound.run();
              },
            };
          },
        };
      },
    } as unknown as D1Database;
    await cleanupStorageFallbackTables({ ...env, DB: racing });
    expect(intercepted).toBe(true);
    expect(await getTaskProgress(env, taskId)).not.toBeNull();
    expect((await rows()).length).toBe(change === "new child" ? 3 : 2);
  });
});
