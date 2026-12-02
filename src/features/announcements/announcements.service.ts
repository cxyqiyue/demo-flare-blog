import type {
  AnnouncementDetail,
  CreateAnnouncementInput,
  ListAnnouncementDeliveriesInput,
  ListAnnouncementsInput,
  ResendAnnouncementInput,
  SendAnnouncementInput,
  UpdateAnnouncementInput,
} from "@/features/announcements/announcements.schema";
import * as AnnouncementRepo from "@/features/announcements/data/announcements.data";
import { err, ok } from "@/lib/errors";
import { sendClaimedAnnouncement } from "./send-announcement";

export async function createAnnouncement(
  context: DbContext,
  data: CreateAnnouncementInput,
) {
  const announcement = await AnnouncementRepo.insertAnnouncement(context.db, {
    title: data.title,
    subject: data.subject,
    bodyHtml: data.bodyHtml,
  });
  return ok(announcement);
}

export async function updateAnnouncement(
  context: DbContext,
  data: UpdateAnnouncementInput,
) {
  const existing = await AnnouncementRepo.findAnnouncementById(
    context.db,
    data.id,
  );
  if (!existing) {
    return err({ reason: "ANNOUNCEMENT_NOT_FOUND" });
  }
  // 已发送的公告不可再改内容
  if (existing.status === "sent" || existing.sendStartedAt) {
    return err({ reason: "ANNOUNCEMENT_ALREADY_SENT" });
  }

  const updated = await AnnouncementRepo.updateAnnouncement(
    context.db,
    data.id,
    {
      title: data.title,
      subject: data.subject,
      bodyHtml: data.bodyHtml,
    },
    true,
  );
  if (!updated) {
    return err({ reason: "ANNOUNCEMENT_ALREADY_SENT" });
  }
  return ok(updated);
}

export async function deleteAnnouncement(
  context: DbContext,
  data: { id: number },
) {
  const deleted = await AnnouncementRepo.deleteAnnouncement(
    context.db,
    data.id,
  );
  if (!deleted) {
    const existing = await AnnouncementRepo.findAnnouncementById(
      context.db,
      data.id,
    );
    return err({
      reason: existing ? "ANNOUNCEMENT_BUSY" : "ANNOUNCEMENT_NOT_FOUND",
    });
  }
  return ok({ success: true });
}

export async function listAnnouncements(
  context: DbContext,
  data: ListAnnouncementsInput,
) {
  const [items, total] = await Promise.all([
    AnnouncementRepo.listAnnouncements(context.db, data),
    AnnouncementRepo.countAnnouncements(context.db),
  ]);
  return { items, total };
}

export async function getAnnouncementDetail(
  context: DbContext,
  data: { id: number },
): Promise<AnnouncementDetail | null> {
  const announcement = await AnnouncementRepo.findAnnouncementById(
    context.db,
    data.id,
  );
  if (!announcement) return null;
  const deliveryStats = await AnnouncementRepo.countAnnouncementDeliveries(
    context.db,
    data.id,
  );
  return { ...announcement, deliveryStats };
}

export async function listAnnouncementDeliveries(
  context: DbContext,
  data: ListAnnouncementDeliveriesInput,
) {
  const items = await AnnouncementRepo.listAnnouncementDeliveries(
    context.db,
    data.announcementId,
    { offset: data.offset, limit: data.limit, status: data.status },
  );
  const deliveryStats = await AnnouncementRepo.countAnnouncementDeliveries(
    context.db,
    data.announcementId,
  );
  const total = data.status ? deliveryStats[data.status] : deliveryStats.total;
  return { items, deliveryStats, total };
}

export async function sendAnnouncement(
  context: DbContext & { executionCtx: ExecutionContext },
  data: SendAnnouncementInput,
) {
  const existing = await AnnouncementRepo.findAnnouncementById(
    context.db,
    data.id,
  );
  if (!existing) return err({ reason: "ANNOUNCEMENT_NOT_FOUND" });
  if (existing.status === "sent")
    return err({ reason: "ANNOUNCEMENT_ALREADY_SENT" });
  const announcement = await AnnouncementRepo.claimAnnouncementSend(
    context.db,
    data.id,
    "draft",
  );
  if (!announcement) return err({ reason: "ANNOUNCEMENT_ALREADY_SENT" });
  const token = announcement.sendClaimToken!;
  try {
    await AnnouncementRepo.initializeAnnouncementRecipients(
      context.db,
      announcement,
    );
    const result = await sendClaimedAnnouncement(context, announcement);
    await AnnouncementRepo.finishAnnouncementSend(context.db, data.id, token);
    return ok({
      success: true,
      recipients: result.recipients,
      sentCount: result.sentCount,
    });
  } finally {
    await AnnouncementRepo.releaseAnnouncementSendClaim(
      context.db,
      data.id,
      token,
    );
  }
}

export async function resendAnnouncement(
  context: DbContext & { executionCtx: ExecutionContext },
  data: ResendAnnouncementInput,
) {
  const existing = await AnnouncementRepo.findAnnouncementById(
    context.db,
    data.id,
  );
  if (!existing) return err({ reason: "ANNOUNCEMENT_NOT_FOUND" });
  if (existing.status !== "sent")
    return err({ reason: "ANNOUNCEMENT_NOT_YET_SENT" });
  const announcement = await AnnouncementRepo.claimAnnouncementSend(
    context.db,
    data.id,
    "sent",
  );
  if (!announcement) return err({ reason: "ANNOUNCEMENT_ALREADY_SENT" });
  const token = announcement.sendClaimToken!;
  try {
    const result = await sendClaimedAnnouncement(
      context,
      announcement,
      data.userIds,
    );
    return ok({
      success: true,
      resent: result.sentCount,
      failed: result.failedCount,
    });
  } finally {
    await AnnouncementRepo.releaseAnnouncementSendClaim(
      context.db,
      data.id,
      token,
    );
  }
}
