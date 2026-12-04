import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const migrationName = "0038_content_snapshots_tokens.sql";
const body = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

function legacyDatabase() {
  const db = new DatabaseSync(":memory:", {
    enableDoubleQuotedStringLiterals: true,
  });
  for (const migration of readdirSync("migrations")
    .filter((name) => name.endsWith(".sql") && name < migrationName)
    .sort()) {
    db.exec(readFileSync(`migrations/${migration}`, "utf8"));
  }
  return db;
}

function migrate(db: DatabaseSync) {
  db.exec(readFileSync(`migrations/${migrationName}`, "utf8"));
}

describe("0038 legacy publication migration", () => {
  it("preserves the existing public body and records honest metadata provenance without exposing draft B", () => {
    const db = legacyDatabase();
    try {
      db.prepare(
        "INSERT INTO posts(id, title, slug, status, summary, content_json, public_content_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(
        1,
        "Legacy title",
        "legacy-public",
        "published",
        "Legacy summary",
        JSON.stringify(body("Draft B must stay private")),
        JSON.stringify(body("Previously public A")),
      );
      db.exec(
        "INSERT INTO categories(id, name) VALUES (1, 'Public category'); INSERT INTO tags(id, name) VALUES (1, 'Public tag'); INSERT INTO post_categories(post_id, category_id, public_category_id) VALUES (1, 1, 1); INSERT INTO post_tags(post_id, tag_id) VALUES (1, 1)",
      );
      migrate(db);
      const row = db.prepare("SELECT * FROM posts WHERE id = 1").get();
      expect(row).toBeDefined();
      const snapshot = JSON.parse(String(row?.public_snapshot_json));
      expect(snapshot).toMatchObject({
        version: 1,
        title: "Legacy title",
        slug: "legacy-public",
        summary: "Legacy summary",
        contentJson: body("Previously public A"),
        category: { id: 1, name: "Public category" },
        tags: [{ id: 1, name: "Public tag" }],
        provenance: {
          metadata: "legacy-current-public-behavior",
          body: "legacy-public-content",
        },
      });
      expect(JSON.stringify(snapshot)).not.toContain(
        "Draft B must stay private",
      );
      expect(JSON.parse(String(row?.content_json))).toEqual(
        body("Draft B must stay private"),
      );
      expect(row?.public_slug).toBe("legacy-public");
      expect(
        db.prepare("SELECT post_id, tag_id, name FROM public_post_tags").all(),
      ).toEqual([{ post_id: 1, tag_id: 1, name: "Public tag" }]);
      db.exec(
        "UPDATE tags SET name = 'Renamed tag' WHERE id = 1; UPDATE categories SET name = 'Renamed category' WHERE id = 1",
      );
      expect(
        JSON.parse(
          String(
            db
              .prepare("SELECT public_snapshot_json FROM posts WHERE id = 1")
              .get()?.public_snapshot_json,
          ),
        ),
      ).toEqual(snapshot);
    } finally {
      db.close();
    }
  });

  it("keeps unavailable public bodies null and never promotes a draft-only body", () => {
    const db = legacyDatabase();
    try {
      const insert = db.prepare(
        "INSERT INTO posts(id, title, slug, status, content_json, public_content_json) VALUES (?, ?, ?, ?, ?, ?)",
      );
      insert.run(
        1,
        "Legacy published",
        "published-without-body",
        "published",
        JSON.stringify(body("Private only")),
        null,
      );
      insert.run(
        2,
        "Legacy draft",
        "draft-only",
        "draft",
        JSON.stringify(body("Unpublished")),
        null,
      );
      insert.run(
        3,
        "Formerly published",
        "former-public",
        "draft",
        JSON.stringify(body("New private draft")),
        JSON.stringify(body("Formerly public")),
      );
      migrate(db);
      const rows = db.prepare("SELECT * FROM posts ORDER BY id").all();
      const published = JSON.parse(String(rows[0].public_snapshot_json));
      expect(published.contentJson).toBeNull();
      expect(published.provenance.body).toBe("unavailable");
      expect(rows[0].public_content_json).toBeNull();
      expect(rows[1].public_snapshot_json).toBeNull();
      expect(rows[1].public_slug).toBeNull();
      expect(rows[2].status).toBe("draft");
      expect(
        JSON.parse(String(rows[2].public_snapshot_json)).contentJson,
      ).toEqual(body("Formerly public"));
    } finally {
      db.close();
    }
  });

  it("backfills distinct nonempty write tokens and reserves both live and editable slugs", () => {
    const db = legacyDatabase();
    try {
      db.exec(
        "INSERT INTO posts(id, title, slug, status) VALUES (1, 'Published', 'public-url', 'published'), (2, 'Draft', 'draft-url', 'draft'); INSERT INTO moments(id) VALUES (1), (2)",
      );
      migrate(db);
      const tokens = [
        ...db.prepare("SELECT save_token FROM posts").all(),
        ...db.prepare("SELECT save_token FROM moments").all(),
      ].map((row) => row.save_token);
      expect(
        tokens.every(
          (token) => typeof token === "string" && /^[0-9a-f]{32}$/.test(token),
        ),
      ).toBe(true);
      expect(new Set(tokens).size).toBe(tokens.length);
      db.exec("UPDATE posts SET slug = 'edited-url' WHERE id = 1");
      expect(() =>
        db.exec(
          "INSERT INTO posts(title, slug) VALUES ('Collision', 'public-url')",
        ),
      ).toThrow("POST_SLUG_RESERVED");
      expect(() =>
        db.exec("UPDATE posts SET slug = 'public-url' WHERE id = 2"),
      ).toThrow("POST_SLUG_RESERVED");
      expect(() =>
        db.exec("UPDATE posts SET public_slug = 'draft-url' WHERE id = 1"),
      ).toThrow("POST_SLUG_RESERVED");
    } finally {
      db.close();
    }
  });
});
