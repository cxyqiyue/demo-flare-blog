import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  generateSQLiteDrizzleJson,
  generateSQLiteMigration,
} from "drizzle-kit/api";
import { describe, expect, it } from "vitest";
import * as schema from "../src/lib/db/schema";

const migrationFiles = readdirSync("migrations")
  .filter((file) => /^\d{4}_.+\.sql$/.test(file))
  .sort();
const journal = JSON.parse(
  readFileSync("migrations/meta/_journal.json", "utf8"),
) as {
  entries: { idx: number; tag: string; when: number }[];
};
const snapshotFiles = readdirSync("migrations/meta")
  .filter((file) => /^\d{4}_snapshot\.json$/.test(file))
  .sort();

// Drizzle generates filenames from the final journal idx, while Wrangler applies
// the existing SQL filenames. Keep these two views aligned without rewriting SQL.
describe("migration metadata baseline", () => {
  it("journals every deployed SQL file with its filename prefix as index", () => {
    expect(journal.entries.map((entry) => `${entry.tag}.sql`)).toEqual(
      migrationFiles,
    );
    for (const [position, entry] of journal.entries.entries()) {
      expect(entry.idx).toBe(Number(entry.tag.slice(0, 4)));
      if (position > 0) {
        expect(entry.when).toBeGreaterThan(journal.entries[position - 1].when);
      }
    }
    expect(snapshotFiles.at(-1)?.slice(0, 4)).toBe(
      journal.entries.at(-1)?.tag.slice(0, 4),
    );
  });

  it("generates no pending DDL from the latest snapshot and current schema", async () => {
    const snapshot = JSON.parse(
      readFileSync(`migrations/meta/${snapshotFiles.at(-1)}`, "utf8"),
    );
    const current = await generateSQLiteDrizzleJson(schema, snapshot.id);
    expect(await generateSQLiteMigration(snapshot, current)).toEqual([]);
  });

  it("replays all forward migrations and matches the latest schema objects", () => {
    const sqlite = new DatabaseSync(":memory:", {
      enableDoubleQuotedStringLiterals: true,
    });
    try {
      for (const migration of migrationFiles) {
        sqlite.exec(readFileSync(`migrations/${migration}`, "utf8"));
      }
      const snapshot = JSON.parse(
        readFileSync(`migrations/meta/${snapshotFiles.at(-1)}`, "utf8"),
      );
      const tables = sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all()
        .map((row) => row.name);
      expect(tables).toEqual(Object.keys(snapshot.tables).sort());
      for (const [name, definition] of Object.entries(snapshot.tables) as [
        string,
        {
          columns: Record<string, unknown>;
          indexes: Record<
            string,
            { columns: string[]; isUnique: boolean; where?: string }
          >;
        },
      ][]) {
        const columns = sqlite.prepare(`PRAGMA table_info("${name}")`).all();
        expect(columns.map((column) => column.name).sort()).toEqual(
          Object.keys(definition.columns).sort(),
        );
        const indexes = sqlite.prepare(`PRAGMA index_list("${name}")`).all();
        for (const [index, expected] of Object.entries(definition.indexes)) {
          if (indexes.some((item) => item.name === index)) continue;
          // Legacy inline UNIQUE constraints have SQLite-assigned names. Match
          // their actual uniqueness/columns rather than inventing a rename DDL.
          const equivalentInlineUnique =
            !expected.where &&
            expected.isUnique &&
            indexes.some((item) => {
              if (item.origin !== "u" || item.unique !== 1) return false;
              const actualColumns = sqlite
                .prepare(`PRAGMA index_info("${item.name}")`)
                .all()
                .map((column) => column.name);
              return (
                JSON.stringify(actualColumns) ===
                JSON.stringify(expected.columns)
              );
            });
          expect(equivalentInlineUnique, `${name}.${index}`).toBe(true);
        }
      }
      expect(sqlite.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      sqlite.close();
    }
  });
});
