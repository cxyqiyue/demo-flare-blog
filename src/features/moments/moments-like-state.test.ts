import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MomentLikesTable, MomentsTable, user } from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";
import { GetMomentLikeStateInputSchema } from "./moments.schema";
import {
  getMomentForEdit,
  getMomentLikeState,
  getPublicMomentsPage,
  toggleMomentLike,
} from "./moments.service";

const cache = vi.hoisted(() => new Map<string, unknown>());
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/features/subscription/service/subscription.service", () => ({
  notifySubscribersOfUpdatedMoment: vi.fn(),
}));
vi.mock("@/features/cache/edge-cache.service", () => ({
  getVersionedJson: vi.fn(
    async (
      _context: unknown,
      _namespace: string,
      key: (version: string) => readonly unknown[],
      _schema: unknown,
      fetcher: () => Promise<unknown>,
    ) => {
      const id = JSON.stringify(key("test-generation"));
      if (!cache.has(id)) cache.set(id, await fetcher());
      return cache.get(id);
    },
  ),
}));
vi.mock("@/lib/invalidate", () => ({ purgeCDNCache: vi.fn() }));
let storage: ReturnType<typeof createNodeD1>;
function context(userId: string) {
  return {
    db: storage.db,
    env: {
      BETTER_AUTH_SECRET: "test-only-secret",
      BETTER_AUTH_URL: "https://example.test",
      ADMIN_EMAIL: "super@example.test",
      GITHUB_CLIENT_ID: "test-client",
      GITHUB_CLIENT_SECRET: "test-client-secret",
      DOMAIN: "example.test",
    },
    session: {
      user: { id: userId, email: `${userId}@example.test`, role: "user" },
    },
    executionCtx: { waitUntil: vi.fn() },
  } as unknown as Parameters<typeof toggleMomentLike>[0];
}
beforeEach(async () => {
  cache.clear();
  storage = createNodeD1();
  await storage.db.insert(user).values(
    ["alice", "bob"].map((id) => ({
      id,
      name: id,
      email: `${id}@example.test`,
      updatedAt: new Date(),
    })),
  );
  await storage.db
    .insert(MomentsTable)
    .values([1, 2, 3, 4].map((id) => ({ id, images: [], content: null })));
  await storage.db.insert(MomentLikesTable).values([
    { momentId: 1, userId: "alice" },
    { momentId: 3, userId: "alice" },
    { momentId: 2, userId: "bob" },
  ]);
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
});

describe("uncached authenticated Moment like state", () => {
  it("returns only the current principal's requested IDs with current counts", async () => {
    const input = GetMomentLikeStateInputSchema.parse({
      momentIds: [1, 2, 1, 4],
      userId: "bob",
    });
    expect(input).not.toHaveProperty("userId");
    expect(await getMomentLikeState(context("alice"), input)).toEqual({
      likedIds: [1],
      likeCounts: { 1: 1, 2: 1, 4: 0 },
    });
    expect(await getMomentLikeState(context("bob"), input)).toEqual({
      likedIds: [2],
      likeCounts: { 1: 1, 2: 1, 4: 0 },
    });
    expect(
      await getMomentLikeState(context("alice"), { momentIds: [3] }),
    ).toEqual({ likedIds: [3], likeCounts: { 3: 1 } });
    expect(
      await getMomentLikeState(context("alice"), { momentIds: [] }),
    ).toEqual({ likedIds: [], likeCounts: {} });
    expect(cache.size).toBe(0);
  });

  it("excludes tokens from every shared public page and reads uncached owner-checked management baselines", async () => {
    await storage.db
      .update(MomentsTable)
      .set({ authorUserId: "alice", saveToken: "private-token-one" })
      .where(eq(MomentsTable.id, 1));
    const alice = context("alice");
    alice.session.user.role = "admin";
    const page = await getPublicMomentsPage(alice, { offset: 0, limit: 4 });
    expect(page.items.every((item) => !("saveToken" in item))).toBe(true);
    expect(JSON.stringify([...cache.values()])).not.toContain(
      "private-token-one",
    );
    expect(await getMomentForEdit(alice, { id: 1 })).toMatchObject({
      error: null,
      data: { id: 1, saveToken: "private-token-one" },
    });
    expect(
      (await getMomentForEdit(context("bob"), { id: 1 })).error?.reason,
    ).toBe("PERMISSION_DENIED");
    const snapshot = structuredClone(page);
    await storage.db
      .update(MomentsTable)
      .set({ authorUserId: "bob", saveToken: "private-token-two" })
      .where(eq(MomentsTable.id, 1));
    expect((await getMomentForEdit(alice, { id: 1 })).error?.reason).toBe(
      "PERMISSION_DENIED",
    );
    expect(await getMomentForEdit(context("bob"), { id: 1 })).toMatchObject({
      error: null,
      data: { id: 1, authorUserId: "bob", saveToken: "private-token-two" },
    });
    const superAdmin = context("super");
    superAdmin.env.ADMIN_EMAIL = "super@example.test";
    superAdmin.session.user.email = "super@example.test";
    expect(await getMomentForEdit(superAdmin, { id: 1 })).toMatchObject({
      error: null,
      data: { id: 1, saveToken: "private-token-two" },
    });
    expect((await getMomentForEdit(alice, { id: 999 })).error?.reason).toBe(
      "NOT_FOUND",
    );
    expect(await getPublicMomentsPage(alice, { offset: 0, limit: 4 })).toEqual(
      snapshot,
    );
    expect(JSON.stringify([...cache.values()])).not.toContain(
      "private-token-two",
    );
  });

  it("bounds input to at most one allowed page and rejects invalid IDs", () => {
    for (const momentIds of [
      [0],
      [-1],
      [1.5],
      Array.from({ length: 101 }, (_, i) => i + 1),
    ]) {
      expect(
        GetMomentLikeStateInputSchema.safeParse({ momentIds }).success,
      ).toBe(false);
    }
  });

  it("reads first-page and revisited likes after toggles even while the public cache is warm", async () => {
    const publicBefore = await getPublicMomentsPage(context("alice"), {
      offset: 0,
      limit: 4,
    });
    const snapshot = structuredClone(publicBefore);
    expect(publicBefore.items.every((item) => item.isLiked === false)).toBe(
      true,
    );
    expect(
      await toggleMomentLike(context("alice"), { momentId: 1 }),
    ).toMatchObject({ error: null, data: { liked: false, likeCount: 0 } });
    expect(
      await getMomentLikeState(context("alice"), { momentIds: [1, 2] }),
    ).toEqual({ likedIds: [], likeCounts: { 1: 0, 2: 1 } });
    expect(
      await toggleMomentLike(context("alice"), { momentId: 2 }),
    ).toMatchObject({ error: null, data: { liked: true, likeCount: 2 } });
    expect(
      await getMomentLikeState(context("alice"), { momentIds: [3, 4] }),
    ).toEqual({ likedIds: [3], likeCounts: { 3: 1, 4: 0 } });
    expect(
      await getMomentLikeState(context("alice"), { momentIds: [1, 2] }),
    ).toEqual({ likedIds: [2], likeCounts: { 1: 0, 2: 2 } });
    expect(
      await getMomentLikeState(context("bob"), { momentIds: [1, 2] }),
    ).toEqual({ likedIds: [2], likeCounts: { 1: 0, 2: 2 } });
    expect(
      await getPublicMomentsPage(context("bob"), { offset: 0, limit: 4 }),
    ).toEqual(snapshot);
    expect([...cache.values()]).toEqual([snapshot]);
    expect(JSON.stringify([...cache.values()])).not.toContain("alice");
    expect(JSON.stringify([...cache.values()])).not.toContain("bob");
  });
});
