import { createServerFn } from "@tanstack/react-start";
import { asc, eq } from "drizzle-orm";
import * as CategoryRepo from "./data/categories.data";
import { z } from "zod";
import * as CacheService from "@/features/cache/cache.service";
import { CategoriesTable } from "@/lib/db/schema";
import { purgeCDNCache } from "@/lib/invalidate";
import {
  adminMiddleware,
  dbMiddleware,
  superAdminMiddleware,
} from "@/lib/middlewares";
import { CATEGORY_DUPLICATE_NAME } from "./category-errors";

export const getCategoriesFn = createServerFn()
  .middleware([dbMiddleware])
  .handler(async ({ context }) => {
    return CategoryRepo.getPublicCategories(context.db);
  });

export const createCategoryFn = createServerFn({ method: "POST" })
  .middleware([superAdminMiddleware])
  .inputValidator(z.object({ name: z.string().trim().min(1).max(80) }))
  .handler(async ({ context, data }) => {
    await context.db.insert(CategoriesTable).values(data).onConflictDoNothing();
    return context.db
      .select()
      .from(CategoriesTable)
      .where(eq(CategoriesTable.name, data.name))
      .get();
  });

export const getCategoriesAdminFn = createServerFn()
  .middleware([adminMiddleware])
  .handler(({ context }) =>
    context.db
      .select()
      .from(CategoriesTable)
      .orderBy(asc(CategoriesTable.name)),
  );

/** Dedicated manager projection; keep the editor's id/name query independent. */
export const getCategoriesManageFn = createServerFn()
  .middleware([adminMiddleware])
  .handler(({ context }) => CategoryRepo.getManageCategories(context.db));

export const updateCategoryFn = createServerFn({ method: "POST" })
  .middleware([superAdminMiddleware])
  .inputValidator(
    z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1).max(80),
    }),
  )
  .handler(async ({ context, data }) => {
    const existing = await context.db
      .select()
      .from(CategoriesTable)
      .where(eq(CategoriesTable.name, data.name))
      .get();
    if (existing && existing.id !== data.id) {
      throw new Error(CATEGORY_DUPLICATE_NAME);
    }
    await CategoryRepo.updateCategory(context.db, data.id, data.name);
    await Promise.all([
      CacheService.bumpVersion(context, "posts:list"),
      CacheService.bumpVersion(context, "posts:detail"),
      purgeCDNCache(context.env, { prefixes: ["/"] }),
    ]);
    return { success: true };
  });

export const deleteCategoryFn = createServerFn({ method: "POST" })
  .middleware([superAdminMiddleware])
  .inputValidator(z.object({ id: z.number().int().positive() }))
  .handler(async ({ context, data }) => {
    await CategoryRepo.deleteCategory(context.db, data.id);
    await Promise.all([
      CacheService.bumpVersion(context, "posts:list"),
      CacheService.bumpVersion(context, "posts:detail"),
      purgeCDNCache(context.env, { prefixes: ["/"] }),
    ]);
    return { success: true };
  });
