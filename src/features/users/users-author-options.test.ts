import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { user } from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";
import {
  banUser,
  getPostAuthorManager,
  setUserRole,
  unbanUser,
} from "./users.service";

let database: ReturnType<typeof createNodeD1>;
const actor = {
  id: "root",
  name: "Root",
  email: "root@example.com",
  role: "admin",
};
function context(current = actor) {
  return {
    db: database.db,
    env: {
      ADMIN_EMAIL: actor.email,
      BETTER_AUTH_SECRET: "test-secret",
      BETTER_AUTH_URL: "https://blog.example.com",
      GITHUB_CLIENT_ID: "test-client",
      GITHUB_CLIENT_SECRET: "test-client-secret",
      DOMAIN: "blog.example.com",
    },
    session: { user: current },
  } as unknown as AdminContext;
}
beforeEach(async () => {
  database = createNodeD1();
  for (const record of [
    actor,
    { id: "admin", name: "Author", email: "author@example.com", role: "admin" },
    { id: "reader", name: "Reader", email: "reader@example.com", role: null },
    {
      id: "banned",
      name: "Banned",
      email: "banned@example.com",
      role: "admin",
      banned: true,
    },
  ]) {
    await database.db.insert(user).values({
      ...record,
      createdAt: new Date(),
      updatedAt: new Date(),
      emailVerified: true,
    });
  }
});
afterEach(() => database.close());

describe("author candidates through the real D1 adapter and user service", () => {
  it("includes ordinary admins but excludes readers and banned admins", async () => {
    const result = await getPostAuthorManager(context());
    expect(result.canEdit).toBe(true);
    expect(result.accounts.map((account) => account.id).sort()).toEqual([
      "admin",
      "root",
    ]);
    expect(result.accounts[0]).not.toHaveProperty("role");
  });
  it("tracks promotion, demotion, ban and unban", async () => {
    await setUserRole(context(), { userId: "reader", role: "admin" });
    expect(
      (await getPostAuthorManager(context())).accounts.map(
        (account) => account.id,
      ),
    ).toContain("reader");
    await banUser(context(), { userId: "reader" });
    expect(
      (await getPostAuthorManager(context())).accounts.map(
        (account) => account.id,
      ),
    ).not.toContain("reader");
    await unbanUser(context(), { userId: "reader" });
    expect(
      (await getPostAuthorManager(context())).accounts.map(
        (account) => account.id,
      ),
    ).toContain("reader");
    await setUserRole(context(), { userId: "reader", role: "user" });
    expect(
      (await getPostAuthorManager(context())).accounts.map(
        (account) => account.id,
      ),
    ).not.toContain("reader");
  });
  it("never exposes author reassignment to an ordinary admin", async () => {
    expect(
      await getPostAuthorManager(
        context({ ...actor, id: "admin", email: "author@example.com" }),
      ),
    ).toEqual({ canEdit: false, accounts: [] });
  });
});
