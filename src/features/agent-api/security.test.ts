import { eq } from "drizzle-orm";
import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { user } from "@/lib/db/schema";
import { AutomationStore } from "./automation";
import { KeyInputSchema } from "./contracts";
import { keyPrincipal, refreshMcpPrincipal } from "./security";
import { AgentConnectionStore } from "./store";

let fixture: ReturnType<typeof createNodeD1>;
let env: Env;
let store: AgentConnectionStore;
let automation: AutomationStore;
beforeEach(async () => {
  fixture = createNodeD1();
  env = { DB: fixture.binding, DOMAIN: "example.test", ADMIN_EMAIL: "root@example.test",
    BETTER_AUTH_URL: "https://example.test", BETTER_AUTH_SECRET: "mcp-principal-local-test-secret-at-least-32-characters",
    GITHUB_CLIENT_ID: "test", GITHUB_CLIENT_SECRET: "test", ENVIRONMENT: "test",
  } as Env;
  await fixture.db.insert(user).values({ id: "root", name: "Root", email: env.ADMIN_EMAIL, role: "admin", emailVerified: true });
  store = new AgentConnectionStore(env.DB, env.ADMIN_EMAIL);
  automation = new AutomationStore(env.DB);
});
afterEach(() => fixture.close());
async function mcpKey(lifetime: "finite" | "permanent") {
  const policy = await automation.setMode("mcp", 0);
  const issued = await store.mint("root", KeyInputSchema.parse({ name: "MCP expiry fixture", requestId: crypto.randomUUID(),
    ...(lifetime === "permanent" ? { expiresIn: { unit: "permanent" } } : {}),
  }));
  const binding = await automation.bind("key", issued.key.id, policy);
  return { ...issued, identity: { ownerId: "root", keyId: issued.key.id, ...binding } };
}
describe("MCP principal live credential revalidation", () => {
  it.each(["finite", "permanent"] as const)("authenticates and refreshes a %s key only for MCP and rejects it immediately after revocation", async (lifetime) => {
    const issued = await mcpKey(lifetime);
    expect(issued.key.expiresAt === null).toBe(lifetime === "permanent");
    await expect(keyPrincipal(fixture.db, env, issued.token)).resolves.toBeNull();
    const principal = await keyPrincipal(fixture.db, env, issued.token, "mcp");
    expect(principal?.automation).toEqual(issued.identity);
    expect(principal?.session.session.expiresAt.getTime()).toBe(issued.key.expiresAt ?? 8640000000000000);
    expect(principal?.session.session.token).toBe("");
    const refreshed = await refreshMcpPrincipal(fixture.db, env, issued.identity);
    expect(refreshed?.automation).toEqual(issued.identity);
    expect(refreshed?.session.session.expiresAt.getTime()).toBe(issued.key.expiresAt ?? 8640000000000000);
    expect(JSON.stringify(refreshed)).not.toContain(issued.token);
    await store.revoke("root", issued.key.id);
    await expect(keyPrincipal(fixture.db, env, issued.token, "mcp")).resolves.toBeNull();
    await expect(refreshMcpPrincipal(fixture.db, env, issued.identity)).resolves.toBeNull();
  });
  it.each(["demoted", "banned", "mode"] as const)("rechecks %s for a permanent key without retaining the bearer secret", async (state) => {
    const issued = await mcpKey("permanent");
    await expect(refreshMcpPrincipal(fixture.db, env, issued.identity)).resolves.not.toBeNull();
    if (state === "demoted") await fixture.db.update(user).set({ email: "former-root@example.test" }).where(eq(user.id, "root"));
    if (state === "banned") await fixture.db.update(user).set({ banned: true, banExpires: null }).where(eq(user.id, "root"));
    if (state === "mode") await automation.setMode("skill", issued.identity.generation);
    await expect(keyPrincipal(fixture.db, env, issued.token, "mcp")).resolves.toBeNull();
    await expect(refreshMcpPrincipal(fixture.db, env, issued.identity)).resolves.toBeNull();
  });
});
