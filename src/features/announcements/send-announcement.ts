import * as EmailService from "@/features/email/service/email.service";
import type { Announcement } from "@/lib/db/schema";
import * as AnnouncementRepo from "./data/announcements.data";

/** The caller holds the announcement's renewable database claim. */
export async function sendClaimedAnnouncement(
  context: DbContext & { executionCtx: ExecutionContext },
  announcement: Announcement,
  userIds?: string[],
) {
  const token = announcement.sendClaimToken;
  if (!token) throw new Error("Announcement send claim is missing.");
  const deliveries = await AnnouncementRepo.findAnnouncementDeliveries(
    context.db,
    announcement.id,
  );
  const selected = userIds?.length ? new Set(userIds) : undefined;
  let sentCount = 0;
  let failedCount = 0;
  for (const delivery of deliveries) {
    if (
      delivery.status === "sent" ||
      (selected && !selected.has(delivery.userId))
    )
      continue;
    await AnnouncementRepo.renewAnnouncementSendClaim(
      context.db,
      announcement.id,
      token,
    );
    let result: Awaited<ReturnType<typeof EmailService.sendEmail>>;
    try {
      result = await EmailService.sendEmail(context, {
        to: delivery.email,
        subject: announcement.subject,
        html: announcement.bodyHtml,
        unsubscribe: { userId: delivery.userId, type: "announcement" },
      });
    } catch (error) {
      await AnnouncementRepo.updateAnnouncementDeliveryStatus(
        context.db,
        delivery.id,
        {
          status: "failed",
          error: error instanceof Error ? error.message : "send failed",
          attempts: delivery.attempts + 1,
        },
        token,
      );
      throw error;
    }
    // SMTP delivery and D1 completion are separate commits. A process crash
    // after provider acceptance still cannot be made strictly exactly-once.
    await AnnouncementRepo.renewAnnouncementSendClaim(
      context.db,
      announcement.id,
      token,
    );
    const failure = result.error;
    await AnnouncementRepo.updateAnnouncementDeliveryStatus(
      context.db,
      delivery.id,
      {
        status: failure ? "failed" : "sent",
        error: failure
          ? "message" in failure && failure.message
            ? String(failure.message)
            : failure.reason
          : null,
        attempts: delivery.attempts + 1,
      },
      token,
    );
    if (failure) failedCount += 1;
    else sentCount += 1;
  }
  return { recipients: deliveries.length, sentCount, failedCount };
}
