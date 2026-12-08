import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const migration = readFileSync("migrations/0043_agent_connection_expiry.sql", "utf8");

describe("connection expiry forward migration", () => {
  it("preserves credentials, receipts, bindings, provenance and every approval state with foreign keys enabled", () => {
    const db = new DatabaseSync(":memory:", { enableDoubleQuotedStringLiterals: true });
    try {
      db.exec("PRAGMA foreign_keys = ON");
      for (const file of readdirSync("migrations").filter((file) => /^\d{4}_.+\.sql$/.test(file) && file < "0043_").sort())
        db.exec(readFileSync(`migrations/${file}`, "utf8"));
      db.exec(`
        INSERT INTO user (id, name, email) VALUES ('owner', 'Owner', 'owner@example.test');
        INSERT INTO posts (id, title, slug, author_id, save_token) VALUES (1, 'Existing post', 'existing', 'owner', 'save-v1');
        INSERT INTO agent_api_keys VALUES ('key', 'owner', 'Existing', 'prefix', 'hash', '["posts:write"]', 'receipt-key', 1000, 86401000, NULL, 2000);
        INSERT INTO agent_api_keys VALUES ('revoked', 'owner', 'Revoked', 'prefix2', 'hash2', '["posts:read"]', 'receipt-revoked', 1000, 86401000, 3000, NULL);
        INSERT INTO agent_pairings VALUES ('issued', 'owner', 'Pair', 'code-hash', '["posts:write"]', 30, 'receipt-pair', 'claim', 'key', 'issued', 1000, 601000, 2000);
        INSERT INTO agent_pairings VALUES ('pending', 'owner', 'Pending', 'pending-hash', '["posts:read"]', 7, 'receipt-pending', NULL, NULL, 'pending', 1000, 601000, NULL);
        INSERT INTO agent_connection_cancellations VALUES ('owner', 'cancelled-request', 1000);
        UPDATE agent_automation_policy SET mode='api', generation=8 WHERE id=1;
        INSERT INTO agent_automation_bindings VALUES ('key', 'key', 'api', 8, 1000), ('pairing', 'issued', 'api', 8, 1000);
        INSERT INTO agent_article_provenance VALUES (1, 'owner', 'key', 'api', 8, 1000, 2000);
        INSERT INTO agent_article_approvals VALUES ('active', 'owner', 'key', 'api', 8, 1, 'save-v1', 'update', NULL, 1000, 601000, NULL, NULL);
        INSERT INTO agent_article_approvals VALUES ('consumed', 'owner', 'key', 'api', 8, 1, 'save-v1', 'delete', NULL, 1000, 601000, 2000, NULL);
        INSERT INTO agent_article_approvals VALUES ('revoked', 'owner', 'key', 'api', 8, 1, 'save-v1', 'restore', 2, 1000, 601000, NULL, 2000);
      `);
      const tables = ["agent_api_keys", "agent_pairings", "agent_connection_cancellations", "agent_automation_policy", "agent_automation_bindings", "agent_article_provenance", "agent_article_approvals"];
      const read = () => Object.fromEntries(tables.map((table) => [table, db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()]));
      const before = read();
      db.exec("BEGIN");
      db.exec(migration);
      db.exec("COMMIT");
      expect(read()).toEqual(before);
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE '__expiry_%'").all()).toEqual([]);
      db.exec("UPDATE agent_api_keys SET expires_at=NULL WHERE id='key'");
      db.exec("UPDATE agent_pairings SET lifetime_days=NULL WHERE id='pending'");
      db.exec("UPDATE agent_api_keys SET expires_at=3153600001000 WHERE id='key'");
      expect(() => db.exec("UPDATE agent_api_keys SET expires_at=3153600001001 WHERE id='key'")).toThrow();
      expect(() => db.exec("UPDATE agent_pairings SET expires_at=601001 WHERE id='pending'")).toThrow();
      expect(() => db.exec("UPDATE agent_article_approvals SET expires_at=601001 WHERE id='active'")).toThrow();
      db.exec("DELETE FROM agent_api_keys WHERE id='key'");
      expect(db.prepare("SELECT key_id FROM agent_pairings WHERE id='issued'").get()?.key_id).toBeNull();
      expect(db.prepare("SELECT * FROM agent_article_approvals").all()).toHaveLength(0);
      expect(db.prepare("SELECT * FROM agent_article_provenance").all()).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});
