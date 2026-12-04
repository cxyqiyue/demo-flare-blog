import type { SQL } from "drizzle-orm";
import { and, asc, desc, eq, inArray, like, or, sql } from "drizzle-orm";
import type { PostStatus, PostVisibility } from "@/lib/db/schema";
import { PostsTable } from "@/lib/db/schema";
import { publicPostPublishedAt, publicPostTitle, publicPostUpdatedAt } from "./public-snapshot";

export type SortField = "publishedAt" | "updatedAt";
export type SortDirection = "ASC" | "DESC";

/** 公开列表默认允许的可见性：公开 + 密码（密码文章列表显示卡片，点进去才拦截） */
export const PUBLIC_LIST_VISIBILITIES: Array<PostVisibility> = [
  "public",
  "password",
];

/** 管理员列表允许的可见性：额外包含私密文章 */
export const ADMIN_LIST_VISIBILITIES: Array<PostVisibility> = [
  "public",
  "password",
  "private",
];

export function buildPostWhereClause(options: {
  status?: PostStatus;
  publicOnly?: boolean; // For public pages - checks publishedAt <= now
  search?: string;
  /** 公开查询默认排除受限（private/password）文章；详情壳路径显式关掉 */
  excludeRestricted?: boolean;
  /** 列表中允许出现的可见性集合；默认仅公开+密码（私密仅管理员可见） */
  allowedVisibilities?: Array<PostVisibility>;
  privateAuthorId?: string;
}) {
  const whereClauses = [];

  if (options.status) {
    whereClauses.push(eq(PostsTable.status, options.status));
  }

  // For public pages, also filter by publishedAt
  if (options.publicOnly) {
    whereClauses.push(eq(PostsTable.status, "published"));
    // Compare date portions only (ignore time-of-day) to avoid timezone issues.
    // publishedAt is stored as Unix seconds; date('now') returns today's UTC date.
    // This matches the isFuturePublishDate() string-based date comparison used in scheduling.
    whereClauses.push(
      sql`date(${publicPostPublishedAt}, 'unixepoch') <= date('now')`,
    );
  }

  // 受限文章不进入列表/相邻/相关/RSS/sitemap 等公开聚合
  // 密码文章默认仍在列表展示（点击后被密码拦截）；私密文章仅管理员列表可见
  if (options.publicOnly && options.excludeRestricted !== false) {
    whereClauses.push(
      or(
        inArray(
          PostsTable.visibility,
          options.allowedVisibilities ?? PUBLIC_LIST_VISIBILITIES,
        ),
        options.privateAuthorId
          ? and(
              eq(PostsTable.visibility, "private"),
              eq(PostsTable.authorId, options.privateAuthorId),
            )
          : undefined,
      ),
    );
  }

  // Search by title
  if (options.search) {
    const searchTerm = options.search.trim();
    if (searchTerm) {
      whereClauses.push(like(options.publicOnly ? publicPostTitle : PostsTable.title, `%${searchTerm}%`));
    }
  }

  return whereClauses.length > 0 ? and(...whereClauses) : undefined;
}

export function buildPostOrderByClause(
  sortDir?: SortDirection,
  sortBy?: SortField,
  publicOnly = false,
): SQL {
  const direction = sortDir ?? "DESC";
  const field = sortBy ?? "updatedAt";
  const orderFn = direction === "DESC" ? desc : asc;
  return orderFn(publicOnly ? field === "publishedAt" ? publicPostPublishedAt : publicPostUpdatedAt : PostsTable[field]);
}
