import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  write: vi.fn(),
  copy: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("node:child_process", () => ({ spawnSync: mocks.spawn }));
vi.mock("node:fs", () => ({
  default: {
    mkdirSync: vi.fn(),
    writeFileSync: mocks.write,
    readdirSync: () => ["0036_announcement_send_claim.sql"],
    existsSync: () => true,
    cpSync: mocks.copy,
    rmSync: mocks.remove,
  },
}));
vi.mock("../../src/lib/db/schema", () => ({
  POST_STATUSES: ["draft", "published"],
  COMMENT_STATUSES: ["pending", "published"],
}));

import { main } from "./main";

const originalArgv = process.argv;
let tableResponse: unknown;
let quickCheck: Array<Record<string, string>>;
let foreignKeys: Array<Record<string, string | number>>;

function executeCalls() {
  return mocks.spawn.mock.calls
    .map((call) => call[1] as Array<string>)
    .filter((args) => args[1] === "d1" && args[2] === "execute");
}

function appliedMigrations() {
  return mocks.spawn.mock.calls.filter((call) =>
    (call[1] as Array<string>).includes("apply"),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  process.argv = [originalArgv[0], "safe-d1-migrate/main.ts"];
  tableResponse = undefined;
  quickCheck = [{ quick_check: "ok" }];
  foreignKeys = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("migration exited");
  });
  mocks.spawn.mockImplementation((_command: string, args: Array<string>) => {
    let data: unknown = {};
    if (args.includes("time-travel")) {
      data = { bookmark: "test-manual-recovery-bookmark" };
    } else if (args[2] === "execute") {
      const sql = args[args.indexOf("--command") + 1];
      if (!args.includes("--command")) {
        data = [{ success: true, results: [{ "Total queries executed": 1 }] }];
      } else if (sql.includes("sqlite_master")) {
        data = tableResponse ?? [
          {
            success: true,
            results: [{ hasPosts: 1, hasComments: 1, hasD1Migrations: 1 }],
          },
        ];
      } else {
        let rows: Array<Record<string, number | string>>;
        if (sql.includes("d1_migrations")) {
          rows = [{ name: "0036_announcement_send_claim.sql" }];
        } else if (sql.includes("quick_check")) {
          rows = quickCheck;
        } else if (sql.includes("foreign_key_check")) {
          rows = foreignKeys;
        } else if (sql.includes("totalPosts")) {
          rows = [{ totalPosts: 2, draftPosts: 1, publishedPosts: 1 }];
        } else if (sql.includes("totalComments")) {
          rows = [
            {
              totalComments: 1,
              rootComments: 1,
              replyComments: 0,
              pendingComments: 0,
              publishedComments: 1,
            },
          ];
        } else {
          throw new Error("Unexpected test query: " + sql);
        }
        data = [{ success: true, results: rows }];
      }
    }
    return { status: 0, stdout: JSON.stringify(data), stderr: "" };
  });
});

afterEach(() => {
  process.argv = originalArgv;
  vi.restoreAllMocks();
});

describe("safe D1 migration query results", () => {
  it("recognizes an existing migrated database and verifies actual query rows", async () => {
    await main();
    expect(console.log).toHaveBeenCalledWith("Pending migrations: none");
    expect(console.log).toHaveBeenCalledWith(
      "Database integrity verification passed.",
    );
    expect(console.log).toHaveBeenCalledWith(
      "Post and comment counts are unchanged.",
    );
    expect(appliedMigrations()).toHaveLength(1);
    expect(executeCalls().length).toBeGreaterThanOrEqual(7);
    for (const args of executeCalls()) {
      expect(args).toContain("--command");
      expect(args).toContain("--remote");
      expect(args).not.toContain("--file");
    }
    expect(mocks.write.mock.calls).toHaveLength(2);
    expect(mocks.copy).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("preserves local persistence scope for every verification query", async () => {
    process.argv.push("--local", "--persist-to", "local-test-state");
    await main();
    for (const args of executeCalls()) {
      expect(args).toContain("--local");
      expect(args).toContain("--persist-to");
      expect(args[args.indexOf("--persist-to") + 1]).toMatch(
        /local-test-state$/,
      );
      expect(args).not.toContain("--remote");
    }
    expect(mocks.copy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["empty envelope", []],
    ["missing result set", [{ success: true }]],
    ["unsuccessful query", [{ success: false, results: [] }]],
    ["non-array results", [{ success: true, results: {} }]],
    ["null result entry", [null]],
    ["null row", [{ success: true, results: [null] }]],
    [
      "multiple query results",
      [
        { success: true, results: [] },
        { success: true, results: [] },
      ],
    ],
    [
      "file import statistics",
      [
        {
          success: true,
          results: [
            {
              "Total queries executed": 1,
              "Rows read": 100,
              "Rows written": 0,
            },
          ],
        },
      ],
    ],
  ])("rejects %s before applying any migration", async (_label, response) => {
    tableResponse = response;
    await expect(main()).rejects.toThrow("Unexpected D1 query response");
    expect(appliedMigrations()).toHaveLength(0);
  });

  it.each([
    "quick_check",
    "foreign_key_check",
  ])("still fails on a genuine %s violation without restoring remote data", async (kind) => {
    if (kind === "quick_check") quickCheck = [{ quick_check: "corrupt page" }];
    else
      foreignKeys = [{ table: "comments", rowid: 1, parent: "posts", fkid: 0 }];
    await expect(main()).rejects.toThrow("migration exited");
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining(kind));
    expect(
      mocks.spawn.mock.calls.some((call) =>
        (call[1] as Array<string>).includes("restore"),
      ),
    ).toBe(false);
    expect(mocks.copy).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
