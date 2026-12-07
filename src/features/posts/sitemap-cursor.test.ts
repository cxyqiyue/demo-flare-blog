import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PostsTable } from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";
import { getPublishedPostsForSitemapBatch } from "./data/posts.data";

let storage: ReturnType<typeof createNodeD1>;
const publicSeconds = Date.parse("2020-01-01T00:00:00Z") / 1000;

beforeEach(() => {
  storage = createNodeD1();
});
afterEach(() => {
  vi.restoreAllMocks();
  storage.close();
});

describe("sitemap cursor bindings", () => {
  it("binds integer seconds while retaining public Date values and the ID tie-break", async () => {
    for (let id = 1; id <= 3; id++) {
      await storage.db.insert(PostsTable).values({
        id,
        title: `Editable B ${id}`,
        slug: `editable-b-${id}`,
        publishedAt: new Date("2040-01-01T00:00:00Z"),
        status: "published",
        publicSlug: `accepted-a-${id}`,
        publicSnapshotJson: {
          version: 1,
          title: `Accepted A ${id}`,
          summary: null,
          slug: `accepted-a-${id}`,
          readTimeInMinutes: 1,
          publishedAt: publicSeconds,
          updatedAt: publicSeconds,
          contentJson: null,
          category: null,
          tags: [],
          provenance: { metadata: "publication", body: "publication" },
        },
      });
    }
    const first = await getPublishedPostsForSitemapBatch(storage.db, {
      limit: 1,
    });
    expect(first.map((post) => post.id)).toEqual([3]);
    expect(first[0].publishedAt).toBeInstanceOf(Date);
    expect(first[0].publishedAt?.toISOString()).toBe(
      "2020-01-01T00:00:00.000Z",
    );
    expect(first[0].slug).toBe("accepted-a-3");

    const bindings: unknown[][] = [];
    const prepare = storage.binding.prepare.bind(storage.binding);
    vi.spyOn(storage.binding, "prepare").mockImplementation((query: string) => {
      const statement = prepare(query);
      const bind = statement.bind.bind(statement);
      statement.bind = (...values: unknown[]) => {
        bindings.push(values);
        return bind(...values);
      };
      return statement;
    });
    const next = await getPublishedPostsForSitemapBatch(storage.db, {
      cursor: {
        publishedAt: new Date(publicSeconds * 1000 + 999),
        id: first[0].id,
      },
      limit: 1,
    });
    expect(next.map((post) => post.id)).toEqual([2]);
    expect(next[0].slug).toBe("accepted-a-2");
    expect(next[0].publishedAt).toEqual(first[0].publishedAt);
    expect(bindings).toHaveLength(1);
    expect(bindings[0].filter((value) => value === publicSeconds)).toHaveLength(
      2,
    );
    expect(
      bindings
        .flat()
        .every(
          (value) =>
            value == null ||
            typeof value === "string" ||
            typeof value === "number",
        ),
    ).toBe(true);
  });
});
