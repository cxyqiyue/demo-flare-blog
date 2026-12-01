import { beforeEach, describe, expect, it, vi } from "vitest";

const search = vi.hoisted(() => ({ upsert: vi.fn(), deleteIndex: vi.fn() }));
vi.mock("@/features/search/service/search.service", () => search);
vi.mock("@/features/posts/services/posts.service", () => ({}));
vi.mock("@/features/cache/cache.service", () => ({}));
vi.mock("@/lib/db", () => ({}));
vi.mock("@/lib/invalidate", () => ({}));

import { isCurrentPublication, upsertPostSearchIndex } from "./helpers";

describe("workflow index visibility transitions", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    "private",
    "password",
  ])("deletes the former public document when visibility becomes %s", async (visibility) => {
    const env = {} as Env;
    const flushPromise = Promise.resolve();
    search.deleteIndex.mockResolvedValue({ id: 42, flushPromise });
    const result = await upsertPostSearchIndex(env, {
      id: 42,
      slug: "formerly-public",
      visibility,
      title: "Old public title",
      summary: "Old public summary",
      contentJson: null,
      tags: [],
    });

    expect(search.deleteIndex).toHaveBeenCalledWith(
      { env },
      { id: 42 },
      { generation: undefined },
    );
    expect(search.upsert).not.toHaveBeenCalled();
    expect(result.flushPromise).toBe(flushPromise);
  });

  it.each([
    null,
    { type: "doc", content: [{ type: "text", text: "Published body" }] },
  ])("indexes only the selected public snapshot, including an empty one", async (publicContentJson) => {
    const env = {} as Env;
    search.upsert.mockResolvedValue({ id: 42 });
    await upsertPostSearchIndex(env, {
      id: 42,
      slug: "published",
      visibility: "public",
      title: "Public title",
      summary: null,
      contentJson: {
        type: "doc",
        content: [{ type: "text", text: "UNPUBLISHED" }],
      },
      publicContentJson,
      tags: [],
      publicationGeneration: 7,
    });
    expect(search.upsert).toHaveBeenCalledWith(
      { env },
      expect.objectContaining({ contentJson: publicContentJson }),
      { generation: 7 },
    );
  });

  it("rejects obsolete and legacy events after a newer publication", () => {
    const post = { status: "published", publicationGeneration: 7 };
    expect(isCurrentPublication(post, 6)).toBe(false);
    expect(isCurrentPublication(post, undefined)).toBe(false);
    expect(isCurrentPublication(post, 7, false)).toBe(false);
    expect(isCurrentPublication(post, 7)).toBe(true);
    expect(isCurrentPublication(null, 7)).toBe(false);
  });
});
