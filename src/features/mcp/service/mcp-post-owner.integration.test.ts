import { env } from "cloudflare:workers";
import {
  createMockSession,
  createTestContext,
  seedUser,
} from "tests/test-utils";
import { beforeEach, describe, expect, it } from "vitest";
import * as Posts from "@/features/posts/services/posts.service";
import { PostsTable } from "@/lib/db/schema";
import type { McpToolContext } from "./mcp.types";

let context: McpToolContext;
let ownId: number;
let otherId: number;
beforeEach(async () => {
  const base = createTestContext();
  const session = createMockSession({
    user: { id: "mcp-owner-a", email: "a@example.com", role: "admin" },
    session: { userId: "mcp-owner-a" },
  });
  context = {
    ...base,
    env: { ...env, ADMIN_EMAIL: "root@example.com" },
    session,
    principal: {
      subject: session.user.id,
      clientId: "client",
      scopes: ["posts:read", "posts:write"],
    },
  };
  await seedUser(context.db, session.user);
  await seedUser(context.db, {
    id: "mcp-owner-b",
    name: "B",
    email: "b@example.com",
    role: "admin",
  });
  const [own, other] = await context.db
    .insert(PostsTable)
    .values([
      {
        title: "Owner A",
        slug: "mcp-owner-a",
        authorId: "mcp-owner-a",
        status: "draft",
        contentJson: null,
      },
      {
        title: "Private owner B",
        slug: "mcp-owner-b",
        authorId: "mcp-owner-b",
        status: "draft",
        visibility: "private",
        contentJson: null,
      },
    ])
    .returning();
  ownId = own.id;
  otherId = other.id;
});

describe("OAuth post ownership at the D1 service boundary", () => {
  it("lists only the consenting admin's own posts", async () => {
    const items = await Posts.getPosts(context, { offset: 0, limit: 20 });
    expect(items.map((post) => post.id)).toEqual([ownId]);
    expect(await Posts.getPostsCount(context, {})).toBe(1);
    expect(await Posts.findPostById(context, { id: otherId })).toBeNull();
  });
  it("cannot mutate a different author's post despite a write scope", async () => {
    const result = await Posts.updatePost(context, {
      id: otherId,
      data: { title: "Changed" },
    });
    expect(result.error?.reason).toBe("PERMISSION_DENIED");
  });
  it("denies an OAuth context whose current user session is missing", async () => {
    const { session: _session, ...withoutSession } = context;
    await expect(
      Posts.getPosts(withoutSession, { offset: 0, limit: 20 }),
    ).rejects.toThrow("UNAUTHENTICATED");
  });
  it("allows configured super-admin ownership across posts", async () => {
    const superContext = {
      ...context,
      session: createMockSession({
        user: { id: "root", email: "root@example.com", role: "user" },
      }),
    };
    const items = await Posts.getPosts(superContext, { offset: 0, limit: 20 });
    expect(items.map((post) => post.id).sort()).toEqual(
      [ownId, otherId].sort(),
    );
  });
});
