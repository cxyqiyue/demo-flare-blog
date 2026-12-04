import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as PostRepo from "@/features/posts/data/posts.data";
import { PostsTable, PostTagsTable, TagsTable } from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";
import * as TagRepo from "./data/tags.data";

let storage: ReturnType<typeof createNodeD1>;

function utcDate(offsetDays: number) {
  const date = new Date();
  date.setUTCHours(12, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date;
}

beforeEach(() => {
  storage = createNodeD1();
});
afterEach(() => storage.close());

describe("tag visibility and publication-day filtering", () => {
  it("counts only public published posts due by the current UTC day", async () => {
    const [tag] = await storage.db
      .insert(TagsTable)
      .values({ name: "visible" })
      .returning();
    const posts = await storage.db
      .insert(PostsTable)
      .values([
        {
          title: "public yesterday",
          slug: "public-yesterday",
          status: "published",
          visibility: "public",
          publishedAt: utcDate(-1),
        },
        {
          title: "public tomorrow",
          slug: "public-tomorrow",
          status: "published",
          visibility: "public",
          publishedAt: utcDate(1),
        },
        {
          title: "password yesterday",
          slug: "password-yesterday",
          status: "published",
          visibility: "password",
          publishedAt: utcDate(-1),
        },
        {
          title: "private yesterday",
          slug: "private-yesterday",
          status: "published",
          visibility: "private",
          publishedAt: utcDate(-1),
        },
        {
          title: "draft yesterday",
          slug: "draft-yesterday",
          status: "draft",
          visibility: "public",
          publishedAt: utcDate(-1),
        },
      ])
      .returning();
    await storage.db
      .insert(PostTagsTable)
      .values(posts.map((post) => ({ postId: post.id, tagId: tag.id })));
    for (const post of posts) {
      if (post.status !== "published") continue;
      const current = await PostRepo.findPostById(storage.db, post.id);
      expect(current).not.toBeNull();
      expect(
        await PostRepo.beginPublication(storage.db, current!),
      ).not.toBeNull();
    }

    const rows = await TagRepo.getAllTagsWithCount(storage.db, {
      publicOnly: true,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(tag.id);
    expect(rows[0]?.postCount).toBe(1);
  });

  it("returns every due published post for conservative cache invalidation, including restricted visibility", async () => {
    const [tag] = await storage.db
      .insert(TagsTable)
      .values({ name: "invalidate" })
      .returning();
    const posts = await storage.db
      .insert(PostsTable)
      .values([
        {
          title: "public yesterday",
          slug: "public-yesterday",
          status: "published",
          visibility: "public",
          publishedAt: utcDate(-1),
        },
        {
          title: "password yesterday",
          slug: "password-yesterday",
          status: "published",
          visibility: "password",
          publishedAt: utcDate(-1),
        },
        {
          title: "private yesterday",
          slug: "private-yesterday",
          status: "published",
          visibility: "private",
          publishedAt: utcDate(-1),
        },
        {
          title: "public tomorrow",
          slug: "public-tomorrow",
          status: "published",
          visibility: "public",
          publishedAt: utcDate(1),
        },
        {
          title: "draft yesterday",
          slug: "draft-yesterday",
          status: "draft",
          visibility: "public",
          publishedAt: utcDate(-1),
        },
      ])
      .returning();
    await storage.db
      .insert(PostTagsTable)
      .values(posts.map((post) => ({ postId: post.id, tagId: tag.id })));
    for (const post of posts) {
      if (post.status !== "published") continue;
      const current = await PostRepo.findPostById(storage.db, post.id);
      expect(current).not.toBeNull();
      expect(
        await PostRepo.beginPublication(storage.db, current!),
      ).not.toBeNull();
    }

    const rows = await TagRepo.getPublishedPostsByTagId(storage.db, tag.id);
    expect(rows.map((post) => post.slug).sort()).toEqual([
      "password-yesterday",
      "private-yesterday",
      "public-yesterday",
    ]);
  });
});
