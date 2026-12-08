import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  APPROVAL_LIFETIME_MS,
  type ArticleAction,
  type ArticleWriteInput,
  ArticleWriteSchema,
  type AutomationIdentity,
  AutomationStore,
} from "./automation";

describe("article automation persisted authorization", () => {
  let fixture: ReturnType<typeof createNodeD1>;
  let store: AutomationStore;
  let now: number;
  let identity: AutomationIdentity;
  const postId = 1;
  const saveToken = "post-version-1";
  const input = (
    action: ArticleAction = "update",
    extra: Partial<ArticleWriteInput> = {},
  ): ArticleWriteInput => ({ postId, saveToken, action, ...extra });
  const run = (sql: string, ...values: (string | number | null)[]) =>
    fixture.binding
      .prepare(sql)
      .bind(...values)
      .run();
  async function seedKey(id: string, ownerId = "owner") {
    await run(
      `INSERT INTO agent_api_keys (id, owner_id, name, prefix, secret_hash, scopes, request_id, created_at, expires_at)
      VALUES (?, ?, ?, 'afk_display', 'not-a-usable-secret', '["posts:read","posts:write"]', ?, ?, ?)`,
      id,
      ownerId,
      `Key ${id}`,
      crypto.randomUUID(),
      now,
      now + 86400000,
    );
  }
  async function seedPost(id = postId, ownerId = "owner") {
    await run(
      "INSERT INTO posts (id, title, slug, save_token, author_id) VALUES (?, ?, ?, ?, ?)",
      id,
      `Article ${id}`,
      `article-${id}`,
      saveToken,
      ownerId,
    );
  }
  async function active(
    keyId = "key-a",
    mode: "api" | "mcp" | "skill" = "api",
  ) {
    const policy = await store.policy();
    const current =
      policy.mode === mode
        ? policy
        : await store.setMode(mode, policy.generation);
    await store.bind("key", keyId, current);
    return {
      ownerId: "owner",
      keyId,
      mode,
      generation: current.generation,
    } satisfies AutomationIdentity;
  }
  async function revision(id: number) {
    await run(
      "INSERT INTO post_revisions (id, post_id, snapshot_json, snapshot_hash) VALUES (?, ?, '{}', ?)",
      id,
      postId,
      `hash-${id}`,
    );
  }
  beforeEach(async () => {
    fixture = createNodeD1();
    now = 1800000000000;
    store = new AutomationStore(fixture.binding, () => now);
    await run(
      "INSERT INTO user (id, name, email, role) VALUES ('owner', 'Owner', 'owner@example.test', 'admin'), ('other', 'Other', 'other@example.test', 'admin')",
    );
    await seedKey("key-a");
    await seedKey("key-b");
    await seedKey("foreign", "other");
    await seedPost();
    identity = await active();
  });
  afterEach(() => fixture?.close());

  it("migration seeds off generation zero and an unbound legacy key fails closed", async () => {
    const clean = createNodeD1();
    try {
      const initial = new AutomationStore(clean.binding);
      await expect(initial.policy()).resolves.toEqual({
        mode: "off",
        generation: 0,
      });
      await expect(initial.binding("key", "legacy")).resolves.toBeNull();
    } finally {
      clean.close();
    }
  });
  it("does not swallow a missing policy table or seed", async () => {
    await run("DELETE FROM agent_automation_policy");
    await expect(store.policy()).rejects.toMatchObject({
      code: "POLICY_UNAVAILABLE",
    });
    await run("DROP TABLE agent_automation_policy");
    await expect(store.policy()).rejects.toThrow(/no such table/);
  });
  it("CAS switches invalidate all bindings even when the selected mode is unchanged", async () => {
    const old = await store.policy();
    const next = await store.setMode("api", old.generation);
    expect(next.generation).toBe(old.generation + 1);
    await expect(store.setMode("skill", old.generation)).rejects.toMatchObject({
      code: "POLICY_CONFLICT",
      status: 409,
    });
    await expect(store.binding("key", identity.keyId)).resolves.toBeNull();
    await expect(store.bind("key", identity.keyId, next)).rejects.toMatchObject(
      { code: "POLICY_CONFLICT" },
    );
    await expect(store.authorizeWrite(identity, input())).rejects.toMatchObject(
      { code: "AUTOMATION_CONNECTION_INVALID" },
    );
  });
  it("admits only one concurrent policy CAS", async () => {
    const old = await store.policy();
    const results = await Promise.allSettled([
      store.setMode("mcp", old.generation),
      store.setMode("skill", old.generation),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);
  });
  it("rejects off, stale and nonexistent credential bindings", async () => {
    const current = await store.policy();
    await expect(store.bind("key", "missing", current)).rejects.toMatchObject({
      code: "POLICY_CONFLICT",
    });
    const off = await store.setMode("off", current.generation);
    await expect(store.bind("key", "key-b", off)).rejects.toMatchObject({
      code: "AUTOMATION_DISABLED",
    });
    await expect(store.bind("key", "key-b", current)).rejects.toMatchObject({
      code: "POLICY_CONFLICT",
    });
  });
  it("uses immutable pairing epochs and rejects a switch before key exchange binding", async () => {
    await run(
      `INSERT INTO agent_pairings (id, owner_id, name, code_hash, scopes, lifetime_days, request_id, state, created_at, expires_at)
      VALUES ('pair-a', 'owner', 'Pair', 'code-hash', '[]', 1, ?, 'pending', ?, ?)`,
      crypto.randomUUID(),
      now,
      now + 600000,
    );
    const old = await store.policy();
    await expect(store.bind("pairing", "pair-a", old)).resolves.toEqual(old);
    const next = await store.setMode("skill", old.generation);
    await expect(store.binding("pairing", "pair-a")).resolves.toBeNull();
    await expect(store.bind("pairing", "pair-a", next)).rejects.toMatchObject({
      code: "POLICY_CONFLICT",
    });
    await expect(store.bind("key", "key-b", old)).rejects.toMatchObject({
      code: "POLICY_CONFLICT",
    });
  });
  it("permits only the recorded key's never-published draft", async () => {
    await store.recordDraft(identity, postId);
    await expect(
      store.authorizeWrite(identity, input()),
    ).resolves.toBeUndefined();
    await expect(
      store.authorizeWrite(await active("key-b"), input()),
    ).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    await expect(
      store.recordDraft(await active("key-b"), postId),
    ).rejects.toMatchObject({ code: "DRAFT_PROVENANCE_REJECTED" });
  });
  it("binds a permanent key, authorizes its draft long after finite expiry and invalidates it on generation change", async () => {
    await seedKey("permanent");
    await run("UPDATE agent_api_keys SET expires_at=NULL WHERE id='permanent'");
    const permanent = await active("permanent");
    await expect(store.binding("key", permanent.keyId)).resolves.toEqual({ mode: permanent.mode, generation: permanent.generation });
    await store.recordDraft(permanent, postId);
    now += 36501 * 86400000;
    await expect(store.authorizeWrite(permanent, input())).resolves.toBeUndefined();
    const grant = await store.approve(permanent, input());
    expect(grant.expiresAt).toBe(now + APPROVAL_LIFETIME_MS);
    await expect(store.authorizeWrite(permanent, input("update", { approvalId: grant.id }))).resolves.toBeUndefined();
    const next = await store.setMode("skill", permanent.generation);
    await expect(store.binding("key", permanent.keyId)).resolves.toBeNull();
    await expect(store.bind("key", permanent.keyId, next)).rejects.toMatchObject({ code: "POLICY_CONFLICT" });
    await expect(store.authorizeWrite(permanent, input())).rejects.toMatchObject({ code: "AUTOMATION_CONNECTION_INVALID" });
  });
  it("never infers ownership from an author or timestamp without provenance", async () => {
    await expect(store.authorizeWrite(identity, input())).rejects.toMatchObject(
      { code: "APPROVAL_REQUIRED" },
    );
    await run("UPDATE posts SET author_id = 'other' WHERE id = 1");
    await expect(store.recordDraft(identity, postId)).rejects.toMatchObject({
      code: "DRAFT_PROVENANCE_REJECTED",
    });
  });
  it.each([
    ["status = 'published'"],
    ["publication_generation = 1"],
    ["public_snapshot_json = '{}'"],
    ["public_content_json = '{}'"],
    ["public_slug = 'was-live'"],
    ["published_at = 1"],
  ])("does not claim or freely edit a previously published post: %s", async (update) => {
    await run(`UPDATE posts SET ${update} WHERE id = 1`);
    await expect(store.recordDraft(identity, postId)).rejects.toMatchObject({
      code: "DRAFT_PROVENANCE_REJECTED",
    });
    await expect(store.authorizeWrite(identity, input())).rejects.toMatchObject(
      { code: "APPROVAL_REQUIRED" },
    );
  });
  it("a browser publish/unpublish cycle cannot reopen draft ownership", async () => {
    await store.recordDraft(identity, postId);
    await run(
      "UPDATE posts SET status = 'draft', publication_generation = 2 WHERE id = 1",
    );
    await expect(store.authorizeWrite(identity, input())).rejects.toMatchObject(
      { code: "APPROVAL_REQUIRED" },
    );
  });
  it.each([
    "publish",
    "sync",
  ] as const)("seals before %s and never reopens after downstream failure", async (action) => {
    await store.recordDraft(identity, postId);
    await store.authorizeWrite(identity, input(action));
    await expect(store.authorizeWrite(identity, input())).rejects.toMatchObject(
      { code: "APPROVAL_REQUIRED" },
    );
  });
  it.each([
    "update",
    "pin",
    "backup",
    "upload",
  ] as const)("supports own draft %s without destroying draft permission", async (action) => {
    await store.recordDraft(identity, postId);
    await expect(
      store.authorizeWrite(identity, input(action)),
    ).resolves.toBeUndefined();
    await expect(
      store.authorizeWrite(identity, input()),
    ).resolves.toBeUndefined();
  });
  it.each([
    "delete",
    "unpublish",
  ] as const)("requires approval even for own draft %s", async (action) => {
    await store.recordDraft(identity, postId);
    await expect(
      store.authorizeWrite(identity, input(action)),
    ).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
  });
  it("rejects stale save tokens before any grant can be issued", async () => {
    await expect(
      store.approve(identity, input("update", { saveToken: "stale" })),
    ).rejects.toMatchObject({ code: "SAVE_TOKEN_CONFLICT", status: 409 });
    await expect(
      store.authorizeWrite(identity, input("update", { saveToken: "stale" })),
    ).rejects.toMatchObject({ code: "SAVE_TOKEN_CONFLICT" });
  });
  it("issues an exact 10-minute approval and atomically consumes it only once", async () => {
    const grant = await store.approve(identity, input());
    expect(grant.expiresAt).toBe(now + APPROVAL_LIFETIME_MS);
    const operation = input("update", { approvalId: grant.id });
    const results = await Promise.allSettled([
      store.authorizeWrite(identity, operation),
      store.authorizeWrite(identity, operation),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);
    await expect(
      store.authorizeWrite(identity, operation),
    ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
  });
  it("never recycles consumed approval after a downstream conflict or timeout", async () => {
    const grant = await store.approve(identity, input("delete"));
    await store.authorizeWrite(
      identity,
      input("delete", { approvalId: grant.id }),
    );
    // The service failed after admission; no completion hook can unconsume the grant.
    expect((await store.listApprovals("owner"))[0].consumedAt).toBe(now);
    await expect(
      store.authorizeWrite(identity, input("delete", { approvalId: grant.id })),
    ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
  });
  it("binds approvals to owner, key, action, article and exact version", async () => {
    const grant = await store.approve(identity, input("update"));
    const wrongKey = await active("key-b");
    await expect(
      store.authorizeWrite(wrongKey, input("update", { approvalId: grant.id })),
    ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
    await expect(
      store.authorizeWrite(
        { ...identity, ownerId: "other" },
        input("update", { approvalId: grant.id }),
      ),
    ).rejects.toMatchObject({ code: "AUTOMATION_CONNECTION_INVALID" });
    await expect(
      store.authorizeWrite(identity, input("delete", { approvalId: grant.id })),
    ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
    await seedPost(2);
    await expect(
      store.authorizeWrite(
        identity,
        input("update", { postId: 2, approvalId: grant.id }),
      ),
    ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
    await run("UPDATE posts SET save_token = 'version-2' WHERE id = 1");
    await expect(
      store.authorizeWrite(
        identity,
        input("update", { saveToken: "version-2", approvalId: grant.id }),
      ),
    ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
  });
  it("requires exact revision binding on restore and revision deletion", async () => {
    await revision(1);
    await revision(2);
    expect(ArticleWriteSchema.safeParse(input("restore")).success).toBe(false);
    expect(
      ArticleWriteSchema.safeParse(input("update", { revisionId: 1 })).success,
    ).toBe(false);
    const grant = await store.approve(
      identity,
      input("restore", { revisionId: 1 }),
    );
    await expect(
      store.authorizeWrite(
        identity,
        input("restore", { revisionId: 2, approvalId: grant.id }),
      ),
    ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
    await expect(
      store.authorizeWrite(
        identity,
        input("revision-delete", { revisionId: 1, approvalId: grant.id }),
      ),
    ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
    await expect(
      store.authorizeWrite(
        identity,
        input("restore", { revisionId: 1, approvalId: grant.id }),
      ),
    ).resolves.toBeUndefined();
    await expect(
      store.approve(identity, input("restore", { revisionId: 999 })),
    ).rejects.toMatchObject({ code: "REVISION_NOT_FOUND" });
  });
  it("expires approvals at the boundary and supports owner-scoped revocation", async () => {
    const grant = await store.approve(identity, input());
    await expect(store.revokeApproval("other", grant.id)).rejects.toMatchObject(
      { code: "APPROVAL_NOT_FOUND" },
    );
    await store.revokeApproval("owner", grant.id);
    await expect(
      store.authorizeWrite(identity, input("update", { approvalId: grant.id })),
    ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
    const expires = await store.approve(identity, input());
    now = expires.expiresAt;
    await expect(
      store.authorizeWrite(
        identity,
        input("update", { approvalId: expires.id }),
      ),
    ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
  });
  it.each([
    "revoked",
    "expired",
    "banned",
    "deleted-owner",
  ] as const)("rechecks live credential and owner after approval: %s", async (state) => {
    const grant = await store.approve(identity, input());
    if (state === "revoked")
      await run(
        "UPDATE agent_api_keys SET revoked_at = ? WHERE id = 'key-a'",
        now,
      );
    if (state === "expired") now += 86400000;
    if (state === "banned")
      await run("UPDATE user SET banned = 1 WHERE id = 'owner'");
    if (state === "deleted-owner")
      await run("DELETE FROM user WHERE id = 'owner'");
    await expect(
      store.authorizeWrite(identity, input("update", { approvalId: grant.id })),
    ).rejects.toMatchObject({ code: "AUTOMATION_CONNECTION_INVALID" });
    await expect(store.binding("key", identity.keyId)).resolves.toBeNull();
  });
  it("allows a finite ban only after its expiry", async () => {
    await run(
      "UPDATE user SET banned = 1, ban_expires = ? WHERE id = 'owner'",
      now + 1000,
    );
    await expect(store.binding("key", identity.keyId)).resolves.toBeNull();
    now += 1000;
    await expect(store.binding("key", identity.keyId)).resolves.toEqual({
      mode: identity.mode,
      generation: identity.generation,
    });
  });
  it("switching mode invalidates grants and provenance even if a new key is bound", async () => {
    await store.recordDraft(identity, postId);
    const grant = await store.approve(identity, input());
    const next = await store.setMode("skill", identity.generation);
    await store.bind("key", "key-b", next);
    const changed: AutomationIdentity = {
      ...identity,
      keyId: "key-b",
      mode: "skill",
      generation: next.generation,
    };
    await expect(
      store.authorizeWrite(identity, input("update", { approvalId: grant.id })),
    ).rejects.toMatchObject({ code: "AUTOMATION_CONNECTION_INVALID" });
    await expect(store.authorizeWrite(changed, input())).rejects.toMatchObject({
      code: "APPROVAL_REQUIRED",
    });
    await expect(
      store.authorizeWrite(changed, input("update", { approvalId: grant.id })),
    ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
  });
  it("lists at most 100 owner-scoped metadata records without credential secrets", async () => {
    for (let index = 0; index < 102; index++)
      await store.approve(identity, input());
    const list = await store.listApprovals("owner");
    expect(list).toHaveLength(100);
    expect(list[0]).toMatchObject({
      ownerId: "owner",
      keyName: "Key key-a",
      keyPrefix: "afk_display",
      postTitle: "Article 1",
    });
    expect(JSON.stringify(list)).not.toMatch(
      /secret_hash|not-a-usable-secret|scopes|content_json|code_hash/,
    );
    await expect(store.listApprovals("other")).resolves.toEqual([]);
  });
  it("rejects array and wildcard mutation targets", () => {
    for (const invalidId of [[1], [1, 2], true, null, "*"]) {
      expect(
        ArticleWriteSchema.safeParse({ ...input(), postId: invalidId }).success,
      ).toBe(false);
    }
    expect(
      ArticleWriteSchema.safeParse({ ...input(), postIds: [1, 2] }).success,
    ).toBe(false);
  });
});
