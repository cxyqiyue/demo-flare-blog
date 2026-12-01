import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  files: new Map<string, string>(),
  commands: [] as string[][],
  applied: [] as string[],
  failed: false,
  failMigration: false,
  failIntegrity: false,
  failRestore: false,
  cp: vi.fn(),
  rm: vi.fn(),
}));
vi.mock("node:fs", () => ({
  default: {
    mkdirSync: vi.fn(),
    existsSync: () => true,
    readdirSync: () => ["0012_unify_moment_comments.sql", "0013_next.sql"],
    writeFileSync: (path: string, content: string) =>
      state.files.set(path, content),
    readFileSync: (path: string) => state.files.get(path),
    rmSync: state.rm,
    cpSync: (...args: unknown[]) => {
      state.cp(...args);
      if (state.failRestore && state.cp.mock.calls.length > 1)
        throw new Error("restore unavailable");
    },
  },
}));
vi.mock("../../src/lib/db/schema", () => ({
  COMMENT_STATUSES: ["published", "pending"],
  POST_STATUSES: ["published", "draft"],
}));
vi.mock("node:child_process", () => ({
  spawnSync: (_program: string, args: string[]) => {
    state.commands.push(args);
    let output: unknown = [];
    let status = 0;
    if (args.includes("time-travel"))
      output = { bookmark: "pre-migration-bookmark" };
    if (args.includes("apply")) {
      state.applied = ["0012_unify_moment_comments.sql"];
      state.failed = state.failMigration;
      if (state.failMigration) status = 1;
      else state.applied.push("0013_next.sql");
    }
    if (args.includes("execute")) {
      const sql = state.files.get(args[args.indexOf("--file") + 1]) ?? "";
      let results: unknown[] = [];
      if (sql.includes("sqlite_master"))
        results = [{ hasPosts: 1, hasComments: 1, hasD1Migrations: 1 }];
      else if (sql.includes("SELECT name"))
        results = state.applied.map((name) => ({ name }));
      else if (sql.includes("quick_check"))
        results = [{ quick_check: state.failIntegrity ? "bad" : "ok" }];
      else if (sql.includes("foreign_key_check")) results = [];
      else if (sql.includes("from posts"))
        results = [
          {
            totalPosts: state.applied.length ? 4 : 3,
            publishedPosts: 2,
            draftPosts: 1,
          },
        ];
      else if (sql.includes("from comments"))
        results = [
          {
            totalComments: state.applied.length ? 10 : 5,
            rootComments: 3,
            replyComments: 2,
            publishedComments: 5,
            pendingComments: 0,
          },
        ];
      output = [{ success: true, results }];
    }
    return {
      stdout: JSON.stringify(output),
      stderr: status ? "migration file 2 failed" : "",
      status,
    };
  },
}));

import { main } from "./main";

const originalArgv = process.argv;
beforeEach(() => {
  state.files.clear();
  state.commands = [];
  state.applied = [];
  state.failed = false;
  state.failMigration = false;
  state.failIntegrity = false;
  state.failRestore = false;
  state.cp.mockClear();
  state.rm.mockClear();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("exit 1");
  });
  process.argv = ["bun", "main.ts", "--remote"];
});
afterEach(() => {
  process.argv = originalArgv;
  vi.restoreAllMocks();
});

describe("safe migration runner", () => {
  it("does not restore a remote database when concurrent writes or migration 0012 change live counts", async () => {
    await expect(main()).resolves.toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("counts changed"),
    );
    expect(state.commands.some((args) => args.includes("restore"))).toBe(false);
  });
  it("reports earlier completed files after a later file fails without remote restore", async () => {
    state.failMigration = true;
    await expect(main()).rejects.toThrow("exit 1");
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("completed in this attempt: 0012_unify"),
    );
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("Manual restore command"),
    );
    expect(state.commands.some((args) => args.includes("restore"))).toBe(false);
  });
  it("restores the local snapshot after a partial migration failure", async () => {
    process.argv = ["bun", "main.ts", "--local"];
    state.failMigration = true;
    await expect(main()).rejects.toThrow("exit 1");
    expect(state.cp).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledWith(
      "Automatic local rollback completed.",
    );
  });
  it("does not restore a no-op local run even when the integrity check fails", async () => {
    process.argv = ["bun", "main.ts", "--local"];
    state.applied = ["0012_unify_moment_comments.sql", "0013_next.sql"];
    state.failIntegrity = true;
    await expect(main()).rejects.toThrow("exit 1");
    expect(state.cp).toHaveBeenCalledTimes(1);
  });
  it("reports a failed local restore and retains the snapshot location", async () => {
    process.argv = ["bun", "main.ts", "--local"];
    state.failMigration = true;
    state.failRestore = true;
    await expect(main()).rejects.toThrow("exit 1");
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining(
        "Automatic local rollback failed: restore unavailable",
      ),
    );
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("Local snapshot path:"),
    );
  });
});
