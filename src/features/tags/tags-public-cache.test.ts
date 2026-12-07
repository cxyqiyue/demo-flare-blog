import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as PostRepo from "@/features/posts/data/posts.data";
import { PostsTable, TagsTable } from "@/lib/db/schema";
import { cacheMiddleware } from "@/lib/hono/middlewares";
import { createNodeD1 } from "../../../tests/node-d1";
import tagsRoute from "./api/hono/tags.list.route";

const state = vi.hoisted(() => ({ db: undefined as DB | undefined }));
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/lib/auth/auth.server", () => ({ getAuth: vi.fn() }));
vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: vi.fn(async () => ({})),
}));
vi.mock("@/features/challenge/service/challenge.service", () => ({
  getChallengeServerConfig: vi.fn(),
  isChallengeReady: vi.fn(() => false),
  isFullSiteChallengeEnabled: vi.fn(() => false),
  verifyAltchaSolutionPayload: vi.fn(),
}));
vi.mock("@/lib/hono/middlewares", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/lib/hono/middlewares")>();
  return {
    ...original,
    baseMiddleware: async (
      c: import("hono").Context,
      next: () => Promise<void>,
    ) => {
      c.set("db", state.db!);
      await next();
    },
  };
});

let storage: ReturnType<typeof createNodeD1>;
let app: Hono<{ Bindings: Env }>;
let post: NonNullable<Awaited<ReturnType<typeof PostRepo.updatePost>>>;
const match = vi.fn();
const put = vi.fn();
const executionCtx = {
  waitUntil: vi.fn(),
  passThroughOnException: vi.fn(),
  props: {},
  exports: {},
} as unknown as ExecutionContext;
const headers = [
  "Cache-Control",
  "CDN-Cache-Control",
  "Cloudflare-CDN-Cache-Control",
];
function request() {
  return app.request("/api/tags", undefined, {} as Env, executionCtx);
}
function expectPrivate(response: Response) {
  for (const header of headers) {
    expect(response.headers.get(header)).toContain("private");
    expect(response.headers.get(header)).toContain("no-store");
  }
}
beforeEach(async () => {
  storage = createNodeD1();
  state.db = storage.db;
  match
    .mockReset()
    .mockResolvedValue(Response.json([{ name: "stale tag", postCount: 99 }]));
  put.mockReset();
  vi.stubGlobal("caches", { default: { match, put } });
  const draft = await PostRepo.insertPost(storage.db, {
    title: "Tag source",
    slug: "tag-source",
    publishedAt: new Date("2020-01-01"),
  });
  const [tag] = await storage.db
    .insert(TagsTable)
    .values({ name: "currently-public-tag" })
    .returning();
  post = (await PostRepo.updatePost(
    storage.db,
    draft.id,
    { status: "published" },
    {
      authorId: draft.authorId,
      generation: draft.publicationGeneration,
      saveToken: draft.saveToken,
    },
    { tagIds: [tag.id] },
  ))!;
  app = new Hono<{ Bindings: Env }>();
  app.route("/api/tags", tagsRoute);
});
afterEach(() => {
  vi.unstubAllGlobals();
  storage.close();
});

describe("anonymous public tags always evaluate current publication eligibility", () => {
  it("uses private no-store at the route even without the outer cache middleware", async () => {
    const response = await request();
    expect(await response.json()).toEqual([
      expect.objectContaining({ name: "currently-public-tag", postCount: 1 }),
    ]);
    expectPrivate(response);
  });

  it.each([
    "private",
    "password",
    "draft",
  ] as const)("bypasses poisoned URL cache after a transition to %s", async (change) => {
    const routed = app;
    app = new Hono<{ Bindings: Env }>();
    app.use("*", cacheMiddleware);
    app.route("/", routed);
    const before = await request();
    expect(await before.json()).toEqual([
      expect.objectContaining({ name: "currently-public-tag", postCount: 1 }),
    ]);
    expectPrivate(before);
    // No namespace bump or CDN purge: live SQL must be reached on the next anonymous read.
    await storage.db
      .update(PostsTable)
      .set(change === "draft" ? { status: "draft" } : { visibility: change })
      .where(eq(PostsTable.id, post.id));
    const after = await request();
    expect(await after.json()).toEqual([]);
    expectPrivate(after);
    expect(match).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });
});
