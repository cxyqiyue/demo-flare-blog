import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const migrationName = "0037_about_article_singleton.sql";
const singletonMigration = readFileSync(`migrations/${migrationName}`, "utf8");
let sqlite: DatabaseSync;

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:", {
    enableDoubleQuotedStringLiterals: true,
  });
  for (const migration of readdirSync("migrations")
    .filter((name) => name.endsWith(".sql") && name < migrationName)
    .sort()) {
    sqlite.exec(readFileSync(`migrations/${migration}`, "utf8"));
  }
});

afterEach(() => sqlite.close());

function insertArticle(id: number) {
  sqlite
    .prepare(
      "INSERT INTO about_article (id, title, markdown, rendered_html, render_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 100, 200)",
    )
    .run(id, `Title ${id}`, `Source ${id}`, `<p>${id}</p>`, "cached");
}

function readArticles() {
  return sqlite.prepare("SELECT * FROM about_article ORDER BY id").all();
}

describe("About singleton forward migration", () => {
  it.each([
    0, 1,
  ])("preserves %i existing rows and enforces a single article", (count) => {
    if (count === 1) insertArticle(42);
    const before = readArticles();
    sqlite.exec(singletonMigration);
    expect(readArticles()).toEqual(before);
    if (count === 0) insertArticle(42);
    expect(() => insertArticle(43)).toThrow(/UNIQUE constraint failed/);
    expect(readArticles()).toHaveLength(1);
    expect(readArticles()[0]).toMatchObject({ id: 42, markdown: "Source 42" });
  });

  it("fails atomically on legacy duplicates and preserves both articles", () => {
    insertArticle(42);
    insertArticle(43);
    const before = readArticles();
    expect(() => sqlite.exec(singletonMigration)).toThrow(
      /UNIQUE constraint failed/,
    );
    expect(readArticles()).toEqual(before);
    expect(
      sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'about_article_singleton_idx'",
        )
        .all(),
    ).toEqual([]);
  });
});
