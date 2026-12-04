import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { getDb } from "@/lib/db";

/** Runs the real D1 Drizzle adapter over isolated in-memory SQLite, never remote bindings. */
export function createNodeD1() {
  const sqlite = new DatabaseSync(":memory:", {
    enableDoubleQuotedStringLiterals: true,
  });
  for (const migration of readdirSync("migrations")
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    sqlite.exec(readFileSync(`migrations/${migration}`, "utf8"));
  }
  function prepare(query: string, bindings: unknown[] = []) {
    const execute = (arrays = false) => {
      const statement = sqlite.prepare(query);
      if (arrays) statement.setReturnArrays(true);
      if (statement.columns().length) {
        return {
          success: true,
          results: statement.all(...(bindings as [])),
          meta: { changes: 0 },
        };
      }
      const result = statement.run(...(bindings as []));
      return {
        success: true,
        results: [],
        meta: {
          changes: Number(result.changes),
          last_row_id: Number(result.lastInsertRowid),
        },
      };
    };
    return {
      executeBatch: execute,
      bind: (...params: unknown[]) => prepare(query, params),
      all: async () => execute(),
      run: async () => execute(),
      raw: async () => execute(true).results,
      first: async (column?: string) => {
        const row = execute().results[0] as Record<string, unknown> | undefined;
        return column ? (row?.[column] ?? null) : (row ?? null);
      },
    };
  }
  const binding = {
    prepare,
    batch: async (statements: ReturnType<typeof prepare>[]) => {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.executeBatch());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    exec: async (query: string) => sqlite.exec(query),
  } as unknown as D1Database;
  return {
    db: getDb({ DB: binding } as Env),
    binding,
    close: () => sqlite.close(),
  };
}
