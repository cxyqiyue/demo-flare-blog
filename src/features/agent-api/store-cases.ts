import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KeyInputSchema } from "./contracts";
import {
  AgentConnectionStore,
  digestSecret,
  generatePairingCode,
  type KeyRow,
  normalizePairingCode,
  PAIR_LIFETIME_MS,
} from "./store";

/** Runs unchanged against Node SQLite and the Linux Worker D1 binding. */
export function connectionStoreCases(
  factory: () =>
    | { binding: D1Database; close?: () => void }
    | Promise<{ binding: D1Database; close?: () => void }>,
) {
  let fixture: Awaited<ReturnType<typeof factory>>;
  let store: AgentConnectionStore;
  let now: number;
  const owner = "api-store-owner";
  const other = "api-store-other";
  const input = (requestId = crypto.randomUUID(), lifetime: "finite" | "permanent" = "finite") =>
    KeyInputSchema.parse({ name: "Research assistant", requestId,
      ...(lifetime === "permanent" ? { expiresIn: { unit: "permanent" } } : {}),
    });
  beforeEach(async () => {
    fixture = await factory();
    now = Date.now();
    await fixture.binding
      .prepare(
        "INSERT INTO user (id,name,email,email_verified,role,created_at,updated_at) VALUES (?,?,?,1,'admin',?,?), (?,?,?,1,'admin',?,?)",
      )
      .bind(
        owner,
        owner,
        "root@example.com",
        now,
        now,
        other,
        other,
        `${other}@example.com`,
        now,
        now,
      )
      .run();
    store = new AgentConnectionStore(
      fixture.binding,
      "root@example.com",
      () => now,
    );
  });
  afterEach(() => fixture?.close?.());
  const scalar = async (sql: string, ...args: unknown[]) =>
    Number(
      await fixture.binding
        .prepare(sql)
        .bind(...args)
        .first("n"),
    );
  describe("credential storage and durable recovery", () => {
    it("rejects ordinary administrators at the SQL issuance guard", async () => {
      await expect(store.mint(other, input())).rejects.toMatchObject({
        code: "ISSUANCE_NOT_ALLOWED",
      });
      await expect(store.createPairing(other, input())).rejects.toMatchObject({
        code: "ISSUANCE_NOT_ALLOWED",
      });
      expect(
        await scalar(
          "SELECT count(*) n FROM agent_api_keys WHERE owner_id=?",
          other,
        ),
      ).toBe(0);
      expect(
        await scalar(
          "SELECT count(*) n FROM agent_pairings WHERE owner_id=?",
          other,
        ),
      ).toBe(0);
    });
    it("identifies the super-administrator by normalized configured email, independently of role", async () => {
      await fixture.binding
        .prepare(
          "UPDATE user SET email='  ROOT@Example.com  ',role=NULL WHERE id=?",
        )
        .bind(owner)
        .run();
      await expect(store.mint(owner, input())).resolves.toHaveProperty("token");
      await expect(store.createPairing(owner, input())).resolves.toHaveProperty(
        "code",
      );
    });
    it("stores hashes only and defaults to thirty days, with one-time metadata-only receipts", async () => {
      const intent = input();
      const result = await store.mint(owner, intent);
      expect(result.token).toMatch(/^afk_[a-f0-9]{24}\.[a-f0-9]{64}$/);
      expect(result.key.expiresAt).toBe(result.key.createdAt + 30 * 86400000);
      const row = await store.findKey(result.key.id);
      expect(row?.secret_hash).toBe(await digestSecret(result.token));
      expect(JSON.stringify(row)).not.toContain(result.token);
      expect(
        JSON.stringify(await store.receipt(owner, intent.requestId)),
      ).not.toContain("secret_hash");
      expect(
        JSON.stringify(await store.receipt(owner, intent.requestId)),
      ).not.toContain(result.token);
      await expect(store.mint(owner, intent)).rejects.toMatchObject({
        code: "RECEIPT_EXISTS",
      });
      expect(await store.receipt(other, intent.requestId)).toEqual({
        state: "not_found",
      });
    });
    it("persists permanent expiry in the key, list and recovery receipt after finite keys expire", async () => {
      const intent = input(crypto.randomUUID(), "permanent");
      const permanent = await store.mint(owner, intent);
      expect(permanent.key.expiresAt).toBeNull();
      expect((await store.findKey(permanent.key.id))?.expires_at).toBeNull();
      now += 1000;
      const finite = await store.mint(owner, input());
      now += 31 * 86400000;
      const keys = await store.listKeys(owner);
      expect(keys[0]).toMatchObject({ id: permanent.key.id, expiresAt: null });
      expect(keys.find((key) => key.id === finite.key.id)?.expiresAt).toBeLessThan(now);
      const receipt = await store.receipt(owner, intent.requestId);
      expect(receipt).toMatchObject({ state: "issued", key: { id: permanent.key.id, expiresAt: null } });
      expect(JSON.stringify(receipt)).not.toContain(permanent.token);
    });
    it.each(["finite", "permanent"] as const)("limits ten active %s keys atomically when creates race", async (lifetime) => {
      const outcomes = await Promise.allSettled(
        Array.from({ length: 14 }, () => store.mint(owner, input(crypto.randomUUID(), lifetime))),
      );
      expect(
        outcomes.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(10);
      expect(
        await scalar(
          "SELECT count(*) n FROM agent_api_keys WHERE owner_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)",
          owner,
          now,
        ),
      ).toBe(10);
      const keys = await store.listKeys(owner);
      expect(keys.every((key) => (key.expiresAt === null) === (lifetime === "permanent"))).toBe(true);
      await store.revoke(owner, keys[0].id);
      await expect(store.mint(owner, input(crypto.randomUUID(), lifetime))).resolves.toHaveProperty("token");
    });
    it("counts permanent keys at pairing creation and exchange and releases capacity only on revocation", async () => {
      const keys = [];
      for (let index = 0; index < 9; index++)
        keys.push(await store.mint(owner, input(crypto.randomUUID(), "permanent")));
      const pair = await store.createPairing(owner, input(crypto.randomUUID(), "permanent"));
      expect(pair.pairing.lifetimeDays).toBeNull();
      expect(pair.pairing.expiresAt).toBe(now + PAIR_LIFETIME_MS);
      await store.mint(owner, input(crypto.randomUUID(), "permanent"));
      await expect(store.mint(owner, input())).rejects.toMatchObject({ code: "ISSUANCE_NOT_ALLOWED" });
      await expect(store.createPairing(owner, input())).rejects.toMatchObject({ code: "ISSUANCE_NOT_ALLOWED" });
      const replacement = await store.getPairing(owner, pair.pairing.id);
      expect(replacement?.state).toBe("cancelled");
      await store.revoke(owner, keys[0].key.id);
      const exchangePair = await store.createPairing(owner, input(crypto.randomUUID(), "permanent"));
      const blocker = await store.mint(owner, input(crypto.randomUUID(), "permanent"));
      await expect(store.exchange(exchangePair.code, crypto.randomUUID())).rejects.toMatchObject({ code: "PAIRING_UNAVAILABLE" });
      expect((await store.getPairing(owner, exchangePair.pairing.id))?.state).toBe("pending");
      await store.revoke(owner, blocker.key.id);
      const issued = await store.exchange(exchangePair.code, crypto.randomUUID());
      expect(issued.key.expiresAt).toBeNull();
      expect((await store.findKey(issued.key.id))?.expires_at).toBeNull();
      expect(await scalar("SELECT count(*) n FROM agent_api_keys WHERE owner_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)", owner, now)).toBe(10);
    });
    it("does not permit cancelling or revoking another owner's resources", async () => {
      const minted = await store.mint(owner, input());
      await expect(store.revoke(other, minted.key.id)).rejects.toMatchObject({
        code: "KEY_NOT_FOUND",
      });
      expect((await store.findKey(minted.key.id))?.revoked_at).toBeNull();
    });
    it("uses thirty-two uniformly selected symbols (160 bits), ten-minute expiry and a single pending pairing", async () => {
      const symbols = generatePairingCode()
        .replace(/^PAIR-/, "")
        .replaceAll("-", "");
      expect(symbols).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{32}$/);
      const first = await store.createPairing(owner, input());
      expect(first.pairing.expiresAt - now).toBe(PAIR_LIFETIME_MS);
      const second = await store.createPairing(owner, input());
      expect((await store.getPairing(owner, first.pairing.id))?.state).toBe(
        "cancelled",
      );
      expect((await store.getPairing(owner, second.pairing.id))?.state).toBe(
        "pending",
      );
      const row = await fixture.binding
        .prepare("SELECT code_hash FROM agent_pairings WHERE id=?")
        .bind(second.pairing.id)
        .first<{ code_hash: string }>();
      expect(row?.code_hash).toBe(
        await digestSecret(normalizePairingCode(second.code)),
      );
      expect(
        JSON.stringify(await store.receipt(owner, input().requestId)),
      ).not.toContain(second.code);
    });
    it.each(["finite", "permanent"] as const)("concurrent %s claims issue one key and return only one token", async (lifetime) => {
      const pair = await store.createPairing(owner, input(crypto.randomUUID(), lifetime));
      expect(pair.pairing.expiresAt).toBe(now + PAIR_LIFETIME_MS);
      const outcomes = await Promise.allSettled(
        Array.from({ length: 8 }, () =>
          store.exchange(pair.code, crypto.randomUUID()),
        ),
      );
      const issued = outcomes.filter((result) => result.status === "fulfilled");
      expect(issued).toHaveLength(1);
      if (issued[0].status === "fulfilled") {
        expect(issued[0].value.key.expiresAt).toBe(lifetime === "permanent" ? null : now + 30 * 86400000);
        expect((await store.findKey(issued[0].value.key.id))?.expires_at).toBe(issued[0].value.key.expiresAt);
      }
      expect(
        await scalar(
          "SELECT count(*) n FROM agent_api_keys WHERE owner_id=?",
          owner,
        ),
      ).toBe(1);
      expect(
        (await store.exchangeStatus(pair.code, crypto.randomUUID())).state,
      ).toBe("issued");
      await expect(
        store.exchange(pair.code, crypto.randomUUID()),
      ).rejects.toMatchObject({ code: "PAIRING_UNAVAILABLE" });
    });
    it.each(["finite", "permanent"] as const)("rejects expired, cancelled and live-demoted or banned %s claims", async (lifetime) => {
      const expired = await store.createPairing(owner, input(crypto.randomUUID(), lifetime));
      now += PAIR_LIFETIME_MS;
      expect(
        (await store.exchangeStatus(expired.code, crypto.randomUUID())).state,
      ).toBe("expired");
      await expect(
        store.exchange(expired.code, crypto.randomUUID()),
      ).rejects.toMatchObject({ code: "PAIRING_UNAVAILABLE" });
      const cancelled = await store.createPairing(owner, input(crypto.randomUUID(), lifetime));
      await store.cancelPairing(owner, cancelled.pairing.id);
      await expect(
        store.exchange(cancelled.code, crypto.randomUUID()),
      ).rejects.toMatchObject({ code: "PAIRING_UNAVAILABLE" });
      const pending = await store.createPairing(owner, input(crypto.randomUUID(), lifetime));
      await fixture.binding
        .prepare(
          "UPDATE user SET email='demoted@example.com',role='admin' WHERE id=?",
        )
        .bind(owner)
        .run();
      await expect(
        store.exchange(pending.code, crypto.randomUUID()),
      ).rejects.toMatchObject({ code: "PAIRING_UNAVAILABLE" });
      await fixture.binding
        .prepare(
          "UPDATE user SET email='root@example.com',role='admin',banned=1,ban_expires=NULL WHERE id=?",
        )
        .bind(owner)
        .run();
      await expect(
        store.exchange(pending.code, crypto.randomUUID()),
      ).rejects.toMatchObject({ code: "PAIRING_UNAVAILABLE" });
      expect(
        await scalar(
          "SELECT count(*) n FROM agent_api_keys WHERE owner_id=?",
          owner,
        ),
      ).toBe(0);
    });
    it("a cancellation tombstone prevents delayed key and pairing creation after not_found", async () => {
      const intent = input();
      expect(await store.receipt(owner, intent.requestId)).toEqual({
        state: "not_found",
      });
      await store.cancelReceipt(owner, intent.requestId);
      await expect(store.mint(owner, intent)).rejects.toMatchObject({
        code: "RECEIPT_EXISTS",
      });
      await expect(store.createPairing(owner, intent)).rejects.toMatchObject({
        code: "RECEIPT_EXISTS",
      });
      expect(await store.receipt(owner, intent.requestId)).toEqual({
        state: "cancelled",
      });
      expect(
        await scalar(
          "SELECT count(*) n FROM agent_api_keys WHERE owner_id=?",
          owner,
        ),
      ).toBe(0);
    });
    it("cancelling an unknown intent revokes a completed exchange and is idempotent", async () => {
      const intent = input();
      const pair = await store.createPairing(owner, intent);
      const exchanged = await store.exchange(pair.code, crypto.randomUUID());
      await store.cancelReceipt(owner, intent.requestId);
      await store.cancelReceipt(owner, intent.requestId);
      expect((await store.findKey(exchanged.key.id))?.revoked_at).toBe(now);
      expect((await store.getPairing(owner, pair.pairing.id))?.state).toBe(
        "cancelled",
      );
      expect(await store.receipt(owner, intent.requestId)).toEqual({
        state: "cancelled",
      });
    });
    it("cancelling a direct issuance revokes the existing key", async () => {
      const intent = input();
      const result = await store.mint(owner, intent);
      await store.cancelReceipt(owner, intent.requestId);
      expect((await store.findKey(result.key.id))?.revoked_at).toBe(now);
    });
    it("a lost batch response exposes receipt metadata without issuing another key", async () => {
      const pair = await store.createPairing(owner, input());
      const claim = crypto.randomUUID();
      let failed = false;
      const unreliable = {
        prepare: fixture.binding.prepare.bind(fixture.binding),
        batch: async (statements: D1PreparedStatement[]) => {
          const result = await fixture.binding.batch(statements);
          if (!failed) {
            failed = true;
            throw new Error("simulated response lost after commit");
          }
          return result;
        },
      } as unknown as D1Database;
      const uncertain = new AgentConnectionStore(
        unreliable,
        "root@example.com",
        () => now,
      );
      await expect(uncertain.exchange(pair.code, claim)).rejects.toMatchObject({
        code: "RECEIPT_UNKNOWN",
        status: 503,
      });
      const status = await store.exchangeStatus(pair.code, claim);
      expect(status).toMatchObject({ state: "issued", requestMatches: true });
      expect(status).not.toHaveProperty("token");
      await expect(store.exchange(pair.code, claim)).rejects.toMatchObject({
        code: "PAIRING_UNAVAILABLE",
      });
      expect(
        await scalar(
          "SELECT count(*) n FROM agent_api_keys WHERE owner_id=?",
          owner,
        ),
      ).toBe(1);
    });
    it("unknown pairing creation can be found then explicitly cancelled, not regenerated blindly", async () => {
      const intent = input();
      const unreliable = {
        prepare: fixture.binding.prepare.bind(fixture.binding),
        batch: async (statements: D1PreparedStatement[]) => {
          await fixture.binding.batch(statements);
          throw new Error("simulated response loss");
        },
      } as unknown as D1Database;
      await expect(
        new AgentConnectionStore(
          unreliable,
          "root@example.com",
          () => now,
        ).createPairing(owner, intent),
      ).rejects.toMatchObject({ code: "RECEIPT_UNKNOWN" });
      expect(await store.receipt(owner, intent.requestId)).toMatchObject({
        state: "pending",
      });
      await store.cancelReceipt(owner, intent.requestId);
      expect(await store.receipt(owner, intent.requestId)).toEqual({
        state: "cancelled",
      });
    });
    it("a direct mint lost after commit returns unknown and can be safely revoked through its receipt", async () => {
      const intent = input();
      let failed = false;
      const wrap = (
        statement: D1PreparedStatement,
        target: boolean,
      ): D1PreparedStatement =>
        new Proxy(statement, {
          get(value, name) {
            if (name === "bind")
              return (...args: unknown[]) => wrap(value.bind(...args), target);
            if (name === "first" && target)
              return async () => {
                const row = await value.first();
                if (!failed) {
                  failed = true;
                  throw new Error("simulated response loss");
                }
                return row;
              };
            const property = Reflect.get(value, name);
            return typeof property === "function"
              ? property.bind(value)
              : property;
          },
        });
      const unreliable = {
        prepare: (sql: string) =>
          wrap(
            fixture.binding.prepare(sql),
            sql.startsWith("INSERT INTO agent_api_keys"),
          ),
        batch: fixture.binding.batch.bind(fixture.binding),
      } as unknown as D1Database;
      await expect(
        new AgentConnectionStore(
          unreliable,
          "root@example.com",
          () => now,
        ).mint(owner, intent),
      ).rejects.toMatchObject({ code: "RECEIPT_UNKNOWN" });
      const receipt = await store.receipt(owner, intent.requestId);
      expect(receipt.state).toBe("issued");
      expect(receipt).not.toHaveProperty("token");
      await store.cancelReceipt(owner, intent.requestId);
      const row = await fixture.binding
        .prepare("SELECT * FROM agent_api_keys WHERE owner_id=?")
        .bind(owner)
        .first<KeyRow>();
      expect(row?.revoked_at).toBe(now);
    });
    it("demotion and permanent ban prevent new keys at the atomic SQL guard", async () => {
      await fixture.binding
        .prepare(
          "UPDATE user SET email='demoted@example.com',role='admin' WHERE id=?",
        )
        .bind(owner)
        .run();
      await expect(store.mint(owner, input())).rejects.toMatchObject({
        code: "ISSUANCE_NOT_ALLOWED",
      });
      await fixture.binding
        .prepare(
          "UPDATE user SET email='root@example.com',role='admin',banned=1,ban_expires=NULL WHERE id=?",
        )
        .bind(owner)
        .run();
      await expect(store.createPairing(owner, input())).rejects.toMatchObject({
        code: "ISSUANCE_NOT_ALLOWED",
      });
      await fixture.binding
        .prepare("UPDATE user SET ban_expires=? WHERE id=?")
        .bind(now - 1, owner)
        .run();
      await expect(store.mint(owner, input())).resolves.toHaveProperty("token");
    });
  });
}
