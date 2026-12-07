import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PostsTable, user } from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";
import * as PostRepo from "./data/posts.data";
import { PostWithTocSchema } from "./schema/posts.schema";
import { findPostBySlug } from "./services/posts.service";

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/features/cache/cache.service", () => ({
  getVersion: vi.fn(async () => "unchanged-version"),
}));
vi.mock("@/features/ai/ai.service", () => ({}));
vi.mock("@/features/posts/services/post-auto-snapshot.service", () => ({}));
vi.mock("@/features/media/service/post-media-access.service", () => ({
  mediaOwnOrigins: () => ["https://example.com"],
  rewritePostMediaUrls: async (_context: unknown, content: unknown) => content,
}));

let storage: ReturnType<typeof createNodeD1>;
let cached: Map<string, Response>;
let background: Promise<unknown>[];
const body = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
function context() {
  return {
    db: storage.db,
    env: { DB: storage.binding, DOMAIN: "example.com" } as Env,
    executionCtx: {
      waitUntil: (task: Promise<unknown>) => background.push(task),
    } as unknown as ExecutionContext,
  };
}
async function publish(slug: string, title: string) {
  const draft = await PostRepo.insertPost(storage.db, {
    title,
    slug,
    authorId: "owner",
    contentJson: body(title),
    publishedAt: new Date("2020-01-01"),
  });
  return (await PostRepo.updatePost(
    storage.db,
    draft.id,
    { status: "published" },
    {
      authorId: draft.authorId,
      generation: draft.publicationGeneration,
      saveToken: draft.saveToken,
    },
  ))!;
}
beforeEach(async () => {
  storage = createNodeD1();
  cached = new Map();
  background = [];
  await storage.db
    .insert(user)
    .values({ id: "owner", email: "owner@example.com", name: "Owner" });
  const cacheKey = (request: Request) => {
    const url = new URL(request.url);
    url.hash = "";
    return url.href;
  };
  vi.stubGlobal("caches", {
    default: {
      match: async (request: Request) => cached.get(cacheKey(request))?.clone(),
      put: async (request: Request, response: Response) => {
        cached.set(cacheKey(request), response.clone());
      },
    },
  });
});
afterEach(async () => {
  await Promise.all(background);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  storage.close();
});

describe("public detail cache follows the current publication identity", () => {
  it("keeps two same-generation slugs with a fragment distinct for the shared SSR/API service", async () => {
    const first = await publish("cache-identity", "First public body");
    const second = await publish("cache-identity#x", "Second public body");
    expect(first.publicationGeneration).toBe(second.publicationGeneration);
    for (const post of [first, second, first, second]) {
      const detail = await findPostBySlug(context(), { slug: post.slug });
      expect(detail).toMatchObject({
        id: post.id,
        slug: post.slug,
        title: post.title,
        contentJson: post.publicContentJson,
        publicationGeneration: post.publicationGeneration,
      });
      await Promise.all(background);
    }
    expect(cached.size).toBe(2);
  });

  it.each([
    "id",
    "slug",
    "publicationGeneration",
  ] as const)("refetches a schema-valid cache entry with the wrong %s", async (field) => {
    const post = await publish("bound-detail", "Authoritative public body");
    const result = await findPostBySlug(context(), { slug: post.slug });
    await Promise.all(background);
    const wrong = {
      ...result,
      [field]: field === "slug" ? "unrelated-slug" : post[field] + 100,
      title: "Wrong cached title",
      contentJson: body("Wrong cached body"),
    };
    expect(PostWithTocSchema.safeParse(wrong).success).toBe(true);
    const key = [...cached.keys()][0];
    cached.set(key, Response.json(wrong));
    const source = vi.spyOn(PostRepo, "findPostBySlug");
    const fresh = await findPostBySlug(context(), { slug: post.slug });
    expect(source).toHaveBeenCalledOnce();
    expect(fresh).toMatchObject({
      id: post.id,
      slug: post.slug,
      title: post.title,
      contentJson: post.publicContentJson,
    });
    await Promise.all(background);
    expect(await cached.get(key)!.clone().json()).toMatchObject({
      id: post.id,
      slug: post.slug,
      title: post.title,
    });
  });

  it("keeps a warmed public body behind the current visibility gate", async () => {
    const post = await publish("revoked-detail", "Former public body");
    await findPostBySlug(context(), { slug: post.slug });
    await Promise.all(background);
    await storage.db
      .update(PostsTable)
      .set({ visibility: "password" })
      .where(eq(PostsTable.id, post.id));
    const detail = await findPostBySlug(context(), { slug: post.slug });
    expect(detail).toMatchObject({
      gate: "password",
      contentJson: null,
      summary: "",
    });
  });
});
