import type { JSONContent } from "@tiptap/react";
import * as CacheService from "@/features/cache/cache.service";
import * as EdgeCacheService from "@/features/cache/edge-cache.service";
import {
  mediaOwnOrigins,
  rewritePostMediaUrls,
} from "@/features/media/service/post-media-access.service";
import * as SubscriptionService from "@/features/subscription/service/subscription.service";
import { isSuperAdmin } from "@/lib/auth/access";
import { err, ok, type Result } from "@/lib/errors";
import { purgeCDNCache } from "@/lib/invalidate";
import {
  looksLikeUnparsedMarkdown,
  normalizeRawMarkdownContent,
} from "@/lib/markdown/raw-markdown";
import * as MomentRepo from "./data/moments.data";
import type {
  CreateMomentInput,
  DeleteMomentInput,
  GetMomentLikeStateInput,
  GetPublicMomentsPageInput,
  MomentLikeState,
  ToggleMomentLikeInput,
  UpdateMomentInput,
} from "./moments.schema";
import {
  MOMENTS_CACHE_KEYS,
  MomentsPageResponseSchema,
} from "./moments.schema";

// ============ Public Methods ============

function extractImageUrls(content: JSONContent | null): string[] {
  if (!content) return [];
  const urls: string[] = [];
  const walk = (node: JSONContent) => {
    if (node.type === "image" && typeof node.attrs?.src === "string") {
      urls.push(node.attrs.src);
    }
    for (const child of node.content ?? []) walk(child);
  };
  walk(content);
  return urls;
}

// 存量「原文 Markdown」动态兜底：转换为富文本 JSON，图片抽入 images[]、
// 正文剥离图片节点 —— 与新发布的动态形态保持一致，前台无需额外改动。
async function normalizeMomentContent(moment: {
  content: JSONContent | null;
  images: string[];
}): Promise<{ content: JSONContent | null; images: string[] }> {
  const { content } = moment;
  if (!looksLikeUnparsedMarkdown(content)) {
    return { content, images: moment.images };
  }
  const normalized = await normalizeRawMarkdownContent(content);
  if (normalized === content) {
    return { content, images: moment.images };
  }
  const mergedImages = Array.from(
    new Set([...moment.images, ...extractImageUrls(normalized)]),
  ).slice(0, 9);
  return { content: stripImageNodes(normalized), images: mergedImages };
}

export async function getPublicMomentsPage(
  context: DbContext & { executionCtx: ExecutionContext },
  input: GetPublicMomentsPageInput,
) {
  const { offset, limit } = input;

  const fetcher = async () => {
    const [moments, total] = await Promise.all([
      MomentRepo.getAllMoments(context.db, { offset, limit }),
      MomentRepo.countAllMoments(context.db),
    ]);

    const momentIds = moments.map((m) => m.id);
    const [likeCounts, commentCounts] = await Promise.all([
      MomentRepo.countMomentLikesForIds(context.db, momentIds),
      MomentRepo.countMomentCommentsForIds(context.db, momentIds),
    ]);

    const items = await Promise.all(
      moments.map(async (moment) => {
        const normalized = await normalizeMomentContent(moment);
        const { saveToken: _saveToken, ...publicMoment } = moment;
        return {
          ...publicMoment,
          ...normalized,
          author: null,
          likeCount: likeCounts[moment.id] ?? 0,
          commentCount: commentCounts[moment.id] ?? 0,
          isLiked: false,
        };
      }),
    );

    return {
      items,
      total,
      offset,
      limit,
      hasNextPage: offset + items.length < total,
      hasPrevPage: offset > 0,
    };
  };

  // 5 分钟 TTL + 每次翻页组合都是独立键，KV 写入消耗高 —— 数据本体
  // 改存 Cache API（免费），版本指针仍走 KV 以保留发布即失效的语义
  const page = await EdgeCacheService.getVersionedJson(
    context,
    "moments:page",
    (version) => MOMENTS_CACHE_KEYS.publicPage(version, offset, limit),
    MomentsPageResponseSchema,
    fetcher,
    { ttl: "5m" },
  );
  const authors = await MomentRepo.getAuthorMap(
    context.db,
    page.items.map((item) => item.authorUserId),
  );
  return rewritePostMediaUrls(context, {
    ...page,
    items: page.items.map((item) => ({
      ...item,
      author: item.authorUserId ? (authors[item.authorUserId] ?? null) : null,
    })),
  });
}

/**
 * 轮换动态页缓存 generation 并清理 CDN。
 * 同步 await（而非 waitUntil）：确保客户端在收到变更响应后立即
 * refetch 就能读到新 generation 的数据，消除"发布后要等几分钟
 * 再刷新才可见"的竞态。
 */
async function invalidateCache(
  context: DbContext & { executionCtx: ExecutionContext },
) {
  await Promise.all([
    CacheService.bumpVersion(context, "moments:page"),
    purgeCDNCache(context.env, {
      urls: ["/moments"],
    }),
  ]);
}

// ============ Admin Methods ============

function stripImageNodes(content: JSONContent | null): JSONContent | null {
  if (!content) return content;
  const walk = (node: JSONContent): JSONContent | null => {
    if (node.type === "image") return null;
    if (node.content) {
      const filtered = node.content.map(walk).filter(Boolean) as JSONContent[];
      return { ...node, content: filtered };
    }
    return node;
  };
  return walk(content);
}

export async function createMoment(
  context: DbContext & { executionCtx: ExecutionContext } & AuthContext,
  data: CreateMomentInput,
) {
  const content = stripImageNodes(data.content as JSONContent | null);

  const moment = await MomentRepo.insertMoment(
    context.db,
    {
      content,
      images: data.images,
      videoUrl: data.videoUrl ?? null,
      authorUserId: context.session.user.id,
    },
    { ownOrigins: mediaOwnOrigins(context.env) },
  );
  if (!moment) return err({ reason: "MOMENT_SAVE_CONFLICT" });

  await invalidateCache(context);
  scheduleMomentNotification(context, moment);

  return ok(moment);
}

export async function getMomentForEdit(
  context: DbContext & AuthContext,
  data: { id: number },
) {
  const moment = await MomentRepo.findMomentById(context.db, data.id);
  if (!moment) return err({ reason: "NOT_FOUND" });
  if (
    !isSuperAdmin(context.session.user, context.env) &&
    moment.authorUserId !== context.session.user.id
  )
    return err({ reason: "PERMISSION_DENIED" });
  const normalized = await normalizeMomentContent(moment);
  return ok({ ...moment, ...normalized });
}

export async function updateMoment(
  context: DbContext & { executionCtx: ExecutionContext } & AuthContext,
  data: UpdateMomentInput,
) {
  const moment = await MomentRepo.findMomentById(context.db, data.id);
  if (!moment) {
    return err({ reason: "NOT_FOUND" });
  }

  if (
    !isSuperAdmin(context.session.user, context.env) &&
    moment.authorUserId !== context.session.user.id
  ) {
    return err({ reason: "PERMISSION_DENIED" });
  }

  if (data.saveToken !== undefined && data.saveToken !== moment.saveToken)
    return err({ reason: "MOMENT_SAVE_CONFLICT" });
  const content = stripImageNodes(data.content as JSONContent | null);

  const updated = await MomentRepo.updateMoment(
    context.db,
    data.id,
    {
      content,
      images: data.images,
      ...(data.videoUrl !== undefined ? { videoUrl: data.videoUrl } : {}),
    },
    {
      authorUserId: moment.authorUserId,
      saveToken: data.saveToken ?? moment.saveToken,
    },
    { ownOrigins: mediaOwnOrigins(context.env) },
  );
  if (!updated) return err({ reason: "MOMENT_SAVE_CONFLICT" });

  await invalidateCache(context);
  if (updated) scheduleMomentNotification(context, updated);

  return ok(updated);
}

function scheduleMomentNotification(
  context: DbContext & { executionCtx: ExecutionContext },
  moment: {
    id: number;
    content: JSONContent | null;
    images: string[];
    videoUrl: string | null;
  },
) {
  context.executionCtx.waitUntil(
    SubscriptionService.notifySubscribersOfUpdatedMoment(
      { db: context.db, env: context.env },
      moment,
    ).catch((error: unknown) => {
      console.error(
        JSON.stringify({
          event: "moment_subscription_notify_failed",
          momentId: moment.id,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }),
  );
}

export async function deleteMoment(
  context: DbContext & { executionCtx: ExecutionContext } & AuthContext,
  data: DeleteMomentInput,
) {
  const moment = await MomentRepo.findMomentById(context.db, data.id);
  if (!moment) {
    return err({ reason: "NOT_FOUND" });
  }

  if (
    !isSuperAdmin(context.session.user, context.env) &&
    moment.authorUserId !== context.session.user.id
  ) {
    return err({ reason: "PERMISSION_DENIED" });
  }

  if (data.saveToken !== undefined && data.saveToken !== moment.saveToken)
    return err({ reason: "MOMENT_SAVE_CONFLICT" });
  if (
    !(await MomentRepo.deleteMoment(context.db, data.id, {
      authorUserId: moment.authorUserId,
      saveToken: data.saveToken ?? moment.saveToken,
    }))
  )
    return err({ reason: "MOMENT_SAVE_CONFLICT" });
  await invalidateCache(context);

  return ok({ success: true });
}

// ============ Authed User Methods ============

/** Uncached, bounded to this page and to the authenticated principal. */
export async function getMomentLikeState(
  context: DbContext & AuthContext,
  data: GetMomentLikeStateInput,
): Promise<MomentLikeState> {
  const momentIds = [...new Set(data.momentIds)];
  if (!momentIds.length) return { likedIds: [], likeCounts: {} };
  const [likedIds, likeCounts] = await Promise.all([
    MomentRepo.getLikedMomentIdsByUser(
      context.db,
      context.session.user.id,
      momentIds,
    ),
    MomentRepo.countMomentLikesForIds(context.db, momentIds),
  ]);
  return {
    likedIds,
    likeCounts: Object.fromEntries(
      momentIds.map((id) => [id, likeCounts[id] ?? 0]),
    ),
  };
}

export async function toggleMomentLike(
  context: DbContext & { executionCtx: ExecutionContext } & AuthContext,
  data: ToggleMomentLikeInput,
): Promise<
  Result<{ liked: boolean; likeCount: number }, { reason: "NOT_FOUND" }>
> {
  const moment = await MomentRepo.findMomentById(context.db, data.momentId);
  if (!moment) {
    return err({ reason: "NOT_FOUND" });
  }

  const userId = context.session.user.id;
  const existing = await MomentRepo.findMomentLike(
    context.db,
    data.momentId,
    userId,
  );

  if (existing) {
    await MomentRepo.deleteMomentLike(context.db, data.momentId, userId);
  } else {
    await MomentRepo.insertMomentLike(context.db, data.momentId, userId);
  }

  const likeCounts = await MomentRepo.countMomentLikesForIds(context.db, [
    data.momentId,
  ]);

  // 点赞不再轮换缓存 generation：高频互动若每次都写 KV + Purge 会
  // 快速耗尽配额。点赞数对其他访客在边缘 TTL（约 5 分钟）内自然收敛，
  // 操作者本人通过响应即时拿到最新计数。

  return ok({
    liked: !existing,
    likeCount: likeCounts[data.momentId] ?? 0,
  });
}
