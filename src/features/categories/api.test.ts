import { beforeEach, describe, expect, it, vi } from "vitest";
import { CATEGORY_DUPLICATE_NAME } from "./category-errors";

const registrations = vi.hoisted(() => new Map<unknown, unknown[]>());
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let middlewares: unknown[] = [];
    const builder = {
      middleware: (values: unknown[]) => {
        middlewares = values;
        return builder;
      },
      inputValidator: () => builder,
      handler: (handler: unknown) => {
        registrations.set(handler, middlewares);
        return handler;
      },
    };
    return builder;
  },
}));
vi.mock("@/features/cache/cache.service", () => ({ bumpVersion: vi.fn() }));
vi.mock("@/features/posts/data/helper", () => ({
  buildPostWhereClause: vi.fn(),
}));
vi.mock("@/lib/invalidate", () => ({ purgeCDNCache: vi.fn() }));
vi.mock("@/lib/middlewares", () => ({
  adminMiddleware: {},
  dbMiddleware: {},
  superAdminMiddleware: {},
}));

import { bumpVersion } from "@/features/cache/cache.service";
import { purgeCDNCache } from "@/lib/invalidate";
import {
  adminMiddleware,
  dbMiddleware,
  superAdminMiddleware,
} from "@/lib/middlewares";
import {
  createCategoryFn,
  deleteCategoryFn,
  getCategoriesAdminFn,
  getCategoriesFn,
  getCategoriesManageFn,
  updateCategoryFn,
} from "./api";

function createDb(existing?: { id: number; name: string }) {
  const get = vi.fn().mockResolvedValue(existing);
  const returning = vi.fn(() => ({}));
  const where = vi.fn(() => ({ returning }));
  const set = vi.fn(() => ({ where }));
  const update = vi.fn(() => ({ set }));
  return {
    select: vi.fn(() => ({ from: () => ({ where: () => ({ get }) }) })),
    batch: vi.fn().mockResolvedValue([[], []]),
    update,
    set,
    where,
  };
}

const updateCategory = updateCategoryFn as unknown as (args: {
  context: { db: ReturnType<typeof createDb>; env: Record<string, never> };
  data: { id: number; name: string };
}) => Promise<{ success: boolean }>;

beforeEach(() => vi.clearAllMocks());

describe("category API permissions", () => {
  it("keeps public reads, administrator reads and super-administrator writes on separate middleware boundaries", () => {
    for (const [read, middleware] of [
      [getCategoriesFn, dbMiddleware],
      [getCategoriesAdminFn, adminMiddleware],
      [getCategoriesManageFn, adminMiddleware],
    ] as const) {
      expect(registrations.get(read)).toHaveLength(1);
      expect(registrations.get(read)?.[0]).toBe(middleware);
    }
    for (const write of [
      createCategoryFn,
      updateCategoryFn,
      deleteCategoryFn,
    ]) {
      expect(registrations.get(write)).toHaveLength(1);
      expect(registrations.get(write)?.[0]).toBe(superAdminMiddleware);
    }
  });
});

describe("category rename errors", () => {
  it("returns a stable duplicate-name code before writing or invalidating caches", async () => {
    const db = createDb({ id: 2, name: "Existing" });
    await expect(
      updateCategory({
        context: { db, env: {} },
        data: { id: 1, name: "Existing" },
      }),
    ).rejects.toThrow(CATEGORY_DUPLICATE_NAME);
    expect(db.update).not.toHaveBeenCalled();
    expect(bumpVersion).not.toHaveBeenCalled();
    expect(purgeCDNCache).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    { id: 1, name: "Existing" },
  ])("preserves valid and unchanged renames (%j)", async (existing) => {
    const db = createDb(existing);
    const context = { db, env: {} };
    await expect(
      updateCategory({ context, data: { id: 1, name: "Existing" } }),
    ).resolves.toEqual({ success: true });
    expect(db.set).toHaveBeenCalledWith({ name: "Existing" });
    expect(bumpVersion).toHaveBeenCalledWith(context, "posts:list");
    expect(bumpVersion).toHaveBeenCalledWith(context, "posts:detail");
    expect(purgeCDNCache).toHaveBeenCalledOnce();
  });
});
