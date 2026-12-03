import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PostsTable, PostTagsTable, TagsTable, user } from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";

vi.mock("@/features/cache/cache.service", () => ({}));
vi.mock("@/features/cache/edge-cache.service", () => ({}));
vi.mock("@/features/posts/services/post-auto-snapshot.service", () => ({}));
vi.mock("@/lib/invalidate", () => ({}));

import * as TagRepo from "./data/tags.data";
import { getTagsByPostId } from "./tags.service";

let storage: ReturnType<typeof createNodeD1>;
let postId: number;
const env = {
  ADMIN_EMAIL: "super@example.com",
  BETTER_AUTH_SECRET: "node-tags-test-secret-at-least-32-characters",
  BETTER_AUTH_URL: "https://example.com",
  GITHUB_CLIENT_ID: "test",
  GITHUB_CLIENT_SECRET: "test",
  DOMAIN: "example.com",
  ENVIRONMENT: "test",
} as Env;

function context(id: string, role = "admin") {
  return {
    db: storage.db,
    env,
    session: { user: { id, email: `${id}@example.com`, role } },
  } as unknown as Parameters<typeof getTagsByPostId>[0];
}

beforeEach(async () => {
  storage = createNodeD1();
  await storage.db.insert(user).values(
    ["owner", "other", "super"].map((id) => ({
      id,
      name: id,
      email: `${id}@example.com`,
    })),
  );
  const [post] = await storage.db
    .insert(PostsTable)
    .values({
      title: "Private tags",
      slug: "private-tags",
      authorId: "owner",
      visibility: "private",
      status: "draft",
    })
    .returning();
  const [tag] = await storage.db
    .insert(TagsTable)
    .values({ name: "secret-tag" })
    .returning();
  await storage.db
    .insert(PostTagsTable)
    .values({ postId: post.id, tagId: tag.id });
  postId = post.id;
});

afterEach(() => {
  vi.restoreAllMocks();
  storage.close();
});

describe("current ownership of private Post tag associations", () => {
  it("denies a non-author ordinary admin and missing Posts", async () => {
    expect(await getTagsByPostId(context("other"), { postId })).toEqual([]);
    expect(
      await getTagsByPostId(context("owner"), { postId: postId + 100 }),
    ).toEqual([]);
  });

  it("allows the current author and the email-derived super-admin", async () => {
    for (const id of ["owner", "super"]) {
      const tags = await getTagsByPostId(context(id, "user"), { postId });
      expect(tags.map((tag) => tag.name)).toEqual(["secret-tag"]);
    }
  });

  it("rechecks ownership in the association statement after an intervening transfer", async () => {
    const original = TagRepo.getTagsByPostId;
    vi.spyOn(TagRepo, "getTagsByPostId").mockImplementationOnce(
      async (db, id, options) => {
        await storage.db
          .update(PostsTable)
          .set({ authorId: "other" })
          .where(eq(PostsTable.id, id));
        return original(db, id, options);
      },
    );
    expect(await getTagsByPostId(context("owner"), { postId })).toEqual([]);
    expect(
      (await getTagsByPostId(context("other"), { postId })).map(
        (tag) => tag.name,
      ),
    ).toEqual(["secret-tag"]);
  });
});
