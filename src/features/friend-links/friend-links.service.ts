import * as CacheService from "@/features/cache/cache.service";
import * as EdgeCacheService from "@/features/cache/edge-cache.service";
import { rewritePostMediaUrls } from "@/features/media/service/post-media-access.service";
import { publishNotificationEvent } from "@/features/notification/service/notification.publisher";
import { serverEnv } from "@/lib/env/server.env";
import { err, ok } from "@/lib/errors";
import { purgeCDNCache } from "@/lib/invalidate";
import * as FriendLinkRepo from "./data/friend-links.data";
import type {
  ApproveFriendLinkInput,
  CreateFriendLinkInput,
  DeleteFriendLinkInput,
  GetAllFriendLinksInput,
  RejectFriendLinkInput,
  SubmitFriendLinkInput,
  UpdateFriendLinkInput,
} from "./friend-links.schema";
import {
  ApprovedFriendLinksResponseSchema,
  FRIEND_LINKS_CACHE_KEYS,
} from "./friend-links.schema";

// ============ Authed User Methods ============

export async function submitFriendLink(
  context: AuthContext & { executionCtx: ExecutionContext },
  data: SubmitFriendLinkInput,
) {
  const existing = await FriendLinkRepo.getFriendLinksByUserId(
    context.db,
    context.session.user.id,
  );
  const hasDuplicateUrl = existing.some(
    (link) => link.siteUrl === data.siteUrl && link.status !== "rejected",
  );
  if (hasDuplicateUrl) {
    return err({ reason: "DUPLICATE_URL" });
  }

  const friendLink = await FriendLinkRepo.insertFriendLink(context.db, {
    siteName: data.siteName,
    siteUrl: data.siteUrl,
    description: data.description,
    logoUrl: data.logoUrl,
    contactEmail: data.contactEmail,
    userId: context.session.user.id,
    status: "pending",
  });

  // Notify admin via email
  const { ADMIN_EMAIL, DOMAIN } = serverEnv(context.env);
  await publishNotificationEvent(context, {
    type: "friend_link.submitted",
    data: {
      to: ADMIN_EMAIL,
      siteName: data.siteName,
      siteUrl: data.siteUrl,
      description: data.description || "",
      submitterName: context.session.user.name,
      reviewUrl: `https://${DOMAIN}/admin/friend-links`,
    },
  });

  return ok(friendLink);
}

export async function getMyFriendLinks(context: AuthContext) {
  return await FriendLinkRepo.getFriendLinksByUserId(
    context.db,
    context.session.user.id,
  );
}

// ============ Public Methods ============

export async function getApprovedFriendLinks(
  context: DbContext & { executionCtx: ExecutionContext },
) {
  const fetcher = async () =>
    ApprovedFriendLinksResponseSchema.parse(
      await FriendLinkRepo.getApprovedFriendLinks(context.db),
    );

  // 公开友链列表改存 Cache API（零 KV 配额），版本指针仍走 KV 保留失效语义
  const links = await EdgeCacheService.getVersionedJson(
    context,
    "friend-links:list",
    FRIEND_LINKS_CACHE_KEYS.approvedList,
    ApprovedFriendLinksResponseSchema,
    fetcher,
    { ttl: "7d" },
  );
  // Also sanitize cache hits rather than relying on their historical shape.
  const publicLinks = ApprovedFriendLinksResponseSchema.parse(links);
  const avatars = await FriendLinkRepo.getApprovedFriendLinkAvatars(
    context.db,
    publicLinks.map((link) => link.id),
  );
  return rewritePostMediaUrls(
    context,
    publicLinks.map((link) => ({
      ...link,
      user: avatars.get(link.id) ?? null,
    })),
  );
}

// ============ Admin Methods ============

function invalidateCache(
  context: DbContext & { executionCtx: ExecutionContext },
) {
  context.executionCtx.waitUntil(
    Promise.all([
      CacheService.bumpVersion(context, "friend-links:list"),
      purgeCDNCache(context.env, {
        urls: ["/friend-links"],
      }),
    ]),
  );
}

export async function createFriendLink(
  context: DbContext & { executionCtx: ExecutionContext },
  data: CreateFriendLinkInput,
) {
  const friendLink = await FriendLinkRepo.insertFriendLink(context.db, {
    siteName: data.siteName,
    siteUrl: data.siteUrl,
    description: data.description,
    logoUrl: data.logoUrl,
    contactEmail: data.contactEmail,
    userId: null,
    status: "approved",
  });

  invalidateCache(context);

  return friendLink;
}

export async function getAllFriendLinks(
  context: DbContext,
  data: GetAllFriendLinksInput,
) {
  const [items, total] = await Promise.all([
    FriendLinkRepo.getAllFriendLinks(context.db, {
      offset: data.offset,
      limit: data.limit,
      status: data.status,
    }),
    FriendLinkRepo.getAllFriendLinksCount(context.db, {
      status: data.status,
    }),
  ]);

  return { items, total };
}

export async function approveFriendLink(
  context: DbContext & { executionCtx: ExecutionContext },
  data: ApproveFriendLinkInput,
) {
  const friendLink = await FriendLinkRepo.findFriendLinkById(
    context.db,
    data.id,
  );
  if (!friendLink) {
    return err({ reason: "NOT_FOUND" });
  }

  const updated = await FriendLinkRepo.transitionFriendLinkStatus(
    context.db,
    data.id,
    "approved",
  );
  if (!updated) {
    const current = await FriendLinkRepo.findFriendLinkById(
      context.db,
      data.id,
    );
    return current?.status === "approved"
      ? ok(current)
      : err({ reason: "NOT_FOUND" });
  }

  invalidateCache(context);

  // Notify submitter if contactEmail exists
  if (friendLink.contactEmail) {
    const { DOMAIN } = serverEnv(context.env);
    await publishNotificationEvent(context, {
      type: "friend_link.approved",
      data: {
        to: friendLink.contactEmail,
        siteName: friendLink.siteName,
        blogUrl: `https://${DOMAIN}`,
      },
    });
  }

  return ok(updated);
}

export async function rejectFriendLink(
  context: DbContext & { executionCtx: ExecutionContext },
  data: RejectFriendLinkInput,
) {
  const friendLink = await FriendLinkRepo.findFriendLinkById(
    context.db,
    data.id,
  );
  if (!friendLink) {
    return err({ reason: "NOT_FOUND" });
  }

  const updated = await FriendLinkRepo.transitionFriendLinkStatus(
    context.db,
    data.id,
    "rejected",
    data.rejectionReason ?? null,
  );
  if (!updated) {
    const current = await FriendLinkRepo.findFriendLinkById(
      context.db,
      data.id,
    );
    return current?.status === "rejected"
      ? ok(current)
      : err({ reason: "NOT_FOUND" });
  }

  if (friendLink.status === "approved") {
    invalidateCache(context);
  }

  // Notify submitter if contactEmail exists
  if (friendLink.contactEmail) {
    await publishNotificationEvent(context, {
      type: "friend_link.rejected",
      data: {
        to: friendLink.contactEmail,
        siteName: friendLink.siteName,
        rejectionReason: data.rejectionReason,
      },
    });
  }

  return ok(updated);
}

export async function updateFriendLink(
  context: DbContext & { executionCtx: ExecutionContext },
  data: UpdateFriendLinkInput,
) {
  const friendLink = await FriendLinkRepo.findFriendLinkById(
    context.db,
    data.id,
  );
  if (!friendLink) {
    return err({ reason: "NOT_FOUND" });
  }

  const { id, ...updateData } = data;

  const updated = await FriendLinkRepo.updateFriendLink(
    context.db,
    id,
    updateData,
  );

  if (friendLink.status === "approved") {
    invalidateCache(context);
  }

  return ok(updated);
}

export async function deleteFriendLink(
  context: DbContext & { executionCtx: ExecutionContext },
  data: DeleteFriendLinkInput,
) {
  const friendLink = await FriendLinkRepo.findFriendLinkById(
    context.db,
    data.id,
  );
  if (!friendLink) {
    return err({ reason: "NOT_FOUND" });
  }

  await FriendLinkRepo.deleteFriendLink(context.db, data.id);

  if (friendLink.status === "approved") {
    invalidateCache(context);
  }

  return ok({ success: true });
}
