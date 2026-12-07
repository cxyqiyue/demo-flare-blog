import { eq } from "drizzle-orm";
import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AutomationMode,
  AutomationStore,
} from "@/features/agent-api/automation";
import { KeyInputSchema } from "@/features/agent-api/contracts";
import { AgentConnectionStore } from "@/features/agent-api/store";
import { user } from "@/lib/db/schema";
import { resolveMcpAuthorization } from "./mcp-authorization";

vi.mock("@/lib/env/server.env", () => ({ serverEnv: (env: Env) => env }));
let fixture: ReturnType<typeof createNodeD1>;
let store: AgentConnectionStore;
let auto: AutomationStore;
let context: DbContext;
beforeEach(async () => {
  fixture = createNodeD1();
  const env = { DB: fixture.binding, ADMIN_EMAIL: "root@example.com" } as Env;
  context = { db: fixture.db, env } as DbContext;
  store = new AgentConnectionStore(env.DB, env.ADMIN_EMAIL);
  auto = new AutomationStore(env.DB);
  await fixture.db.insert(user).values({
    id: "root",
    name: "Root",
    email: env.ADMIN_EMAIL,
    emailVerified: true,
    role: "user",
  });
  await fixture.db.insert(user).values({
    id: "editor",
    name: "Editor",
    email: "editor@example.com",
    emailVerified: true,
    role: "admin",
  });
});
afterEach(() => fixture.close());
const request = (token?: string) =>
  new Request("https://blog.example/mcp", {
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  });
async function mint(mode: AutomationMode = "mcp", bound = true) {
  const policy = await auto.setMode(mode, (await auto.policy()).generation);
  const key = await store.mint(
    "root",
    KeyInputSchema.parse({
      name: "mcp test",
      scopes: ["posts:read"],
      requestId: crypto.randomUUID(),
    }),
  );
  if (bound) await auto.bind("key", key.key.id, policy);
  return key;
}
describe("MCP effective article authorization", () => {
  it("uses only the bound key scopes and configured super-admin subject even with a user role", async () => {
    const key = await mint();
    const result = await resolveMcpAuthorization(context, request(key.token));
    expect(result?.principal).toEqual({
      clientId: null,
      subject: "root",
      scopes: ["posts:read"],
    });
    expect(result?.agentPrincipal.scopes).toEqual(["posts:read"]);
    expect(result?.session.user.id).toBe("root");
    expect(result?.session.user.role).toBe("user");
    expect(result?.automation).toEqual({
      ownerId: "root",
      keyId: key.key.id,
      mode: "mcp",
      generation: 1,
    });
  });
  it.each([
    "api",
    "skill",
  ] as const)("rejects a credential bound to %s rather than MCP", async (mode) => {
    const key = await mint(mode);
    expect(
      await resolveMcpAuthorization(context, request(key.token)),
    ).toBeNull();
  });
  it("rejects off policy, unbound legacy keys and broad opaque OAuth credentials", async () => {
    const key = await mint("mcp", false);
    expect(
      await resolveMcpAuthorization(context, request(key.token)),
    ).toBeNull();
    expect(
      await resolveMcpAuthorization(context, request("legacy-oauth-token")),
    ).toBeNull();
    await auto.setMode("off", 1);
    expect(
      await resolveMcpAuthorization(context, request(key.token)),
    ).toBeNull();
  });
  it("invalidates the old epoch permanently after switching away and back to MCP", async () => {
    const key = await mint();
    expect(
      await resolveMcpAuthorization(context, request(key.token)),
    ).not.toBeNull();
    await auto.setMode("api", 1);
    await auto.setMode("mcp", 2);
    expect(
      await resolveMcpAuthorization(context, request(key.token)),
    ).toBeNull();
  });
  it("rejects an ordinary administrator's legacy key and a removed super-admin immediately", async () => {
    const key = await mint();
    await fixture.db
      .update(user)
      .set({ email: "former-root@example.com", role: "admin" })
      .where(eq(user.id, "root"));
    expect(
      await resolveMcpAuthorization(context, request(key.token)),
    ).toBeNull();
    await fixture.binding
      .prepare("UPDATE agent_api_keys SET owner_id='editor' WHERE id=?")
      .bind(key.key.id)
      .run();
    expect(
      await resolveMcpAuthorization(context, request(key.token)),
    ).toBeNull();
  });
  it("rechecks permanent/temporary bans, allowing only an expired ban", async () => {
    const key = await mint();
    for (const banExpires of [null, new Date(Date.now() + 60000)]) {
      await fixture.db
        .update(user)
        .set({ banned: true, banExpires })
        .where(eq(user.id, "root"));
      expect(
        await resolveMcpAuthorization(context, request(key.token)),
      ).toBeNull();
    }
    await fixture.db
      .update(user)
      .set({ banExpires: new Date(Date.now() - 60000) })
      .where(eq(user.id, "root"));
    expect(
      await resolveMcpAuthorization(context, request(key.token)),
    ).not.toBeNull();
  });
  it("rejects revoked, expired, tampered, absent and malformed bearer credentials", async () => {
    const key = await mint();
    expect(await resolveMcpAuthorization(context, request())).toBeNull();
    expect(
      await resolveMcpAuthorization(context, request("malformed")),
    ).toBeNull();
    expect(
      await resolveMcpAuthorization(
        context,
        request(key.token.slice(0, -1) + (key.token.endsWith("a") ? "b" : "a")),
      ),
    ).toBeNull();
    // Keep the synthetic lifetime valid even when mint and expiry share a millisecond.
    const expiredAt = Date.now() - 1000;
    await fixture.binding
      .prepare(
        "UPDATE agent_api_keys SET created_at=?, expires_at=? WHERE id=?",
      )
      .bind(expiredAt - 60000, expiredAt, key.key.id)
      .run();
    expect(
      await resolveMcpAuthorization(context, request(key.token)),
    ).toBeNull();
    await fixture.binding
      .prepare("UPDATE agent_api_keys SET expires_at=? WHERE id=?")
      .bind(Date.now() + 60000, key.key.id)
      .run();
    await store.revoke("root", key.key.id);
    expect(
      await resolveMcpAuthorization(context, request(key.token)),
    ).toBeNull();
  });
});
