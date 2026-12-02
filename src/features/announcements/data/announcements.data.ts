import {
  and,
  eq,
  inArray,
  isNull,
  lt,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type {
  Announcement,
  AnnouncementDelivery,
  AnnouncementDeliveryStatus,
  AnnouncementStatus,
} from "@/lib/db/schema";
import {
  AnnouncementDeliveriesTable,
  AnnouncementsTable,
  EmailUnsubscriptionsTable,
  user,
} from "@/lib/db/schema";

// ==================== Announcements ====================

export async function insertAnnouncement(
  db: DB,
  data: {
    title: string;
    subject: string;
    bodyHtml: string;
  },
): Promise<Announcement> {
  const [row] = await db
    .insert(AnnouncementsTable)
    .values({ ...data })
    .returning();
  return row;
}

export async function updateAnnouncement(
  db: DB,
  id: number,
  data: Partial<{
    title: string;
    subject: string;
    bodyHtml: string;
    status: AnnouncementStatus;
    recipientCount: number;
    sentAt: Date;
  }>,
  draftOnly = false,
): Promise<Announcement | undefined> {
  const [row] = await db
    .update(AnnouncementsTable)
    .set(data)
    .where(
      and(
        eq(AnnouncementsTable.id, id),
        draftOnly
          ? and(
              eq(AnnouncementsTable.status, "draft"),
              isNull(AnnouncementsTable.sendStartedAt),
            )
          : undefined,
      ),
    )
    .returning();
  return row;
}

export async function deleteAnnouncement(db: DB, id: number): Promise<boolean> {
  const [deleted] = await db
    .delete(AnnouncementsTable)
    .where(
      and(
        eq(AnnouncementsTable.id, id),
        isNull(AnnouncementsTable.sendClaimToken),
      ),
    )
    .returning({ id: AnnouncementsTable.id });
  return !!deleted;
}

const SEND_CLAIM_MS = 5 * 60_000;

/** One durable claim serializes initial sends and failed-delivery retries. */
export async function claimAnnouncementSend(
  db: DB,
  id: number,
  status: AnnouncementStatus,
) {
  const token = crypto.randomUUID();
  const now = new Date();
  const [row] = await db
    .update(AnnouncementsTable)
    .set({
      sendClaimToken: token,
      sendClaimUntil: new Date(now.getTime() + SEND_CLAIM_MS),
      sendStartedAt: sql`coalesce(${AnnouncementsTable.sendStartedAt}, ${Math.floor(now.getTime() / 1000)})`,
    })
    .where(
      and(
        eq(AnnouncementsTable.id, id),
        eq(AnnouncementsTable.status, status),
        or(
          isNull(AnnouncementsTable.sendClaimToken),
          lt(AnnouncementsTable.sendClaimUntil, now),
        ),
      ),
    )
    .returning();
  return row;
}

export async function renewAnnouncementSendClaim(
  db: DB,
  id: number,
  token: string,
) {
  const [row] = await db
    .update(AnnouncementsTable)
    .set({
      sendClaimUntil: new Date(Date.now() + SEND_CLAIM_MS),
    })
    .where(
      and(
        eq(AnnouncementsTable.id, id),
        eq(AnnouncementsTable.sendClaimToken, token),
      ),
    )
    .returning({ id: AnnouncementsTable.id });
  if (!row) throw new Error("Announcement send claim was lost; retry later.");
}

export async function releaseAnnouncementSendClaim(
  db: DB,
  id: number,
  token: string,
) {
  await db
    .update(AnnouncementsTable)
    .set({ sendClaimToken: null, sendClaimUntil: null })
    .where(
      and(
        eq(AnnouncementsTable.id, id),
        eq(AnnouncementsTable.sendClaimToken, token),
      ),
    );
}

export async function initializeAnnouncementRecipients(
  db: DB,
  announcement: Announcement,
) {
  if (announcement.recipientsInitialized) return;
  const recipients = await listAnnouncementRecipients(db);
  const inserts = [];
  // D1 limits the number of bound parameters in one statement.
  for (let i = 0; i < recipients.length; i += 10) {
    inserts.push(
      db
        .insert(AnnouncementDeliveriesTable)
        .values(
          recipients.slice(i, i + 10).map((recipient) => ({
            announcementId: announcement.id,
            userId: recipient.userId,
            email: recipient.email,
          })),
        )
        .onConflictDoNothing(),
    );
  }
  await db.batch([
    // The NOT NULL column makes a lost claim abort the entire atomic batch,
    // including the inserts, rather than appending to a successor's snapshot.
    db
      .update(AnnouncementsTable)
      .set({
        recipientsInitialized: sql`case when ${AnnouncementsTable.sendClaimToken} = ${announcement.sendClaimToken} then 1 else null end`,
        recipientCount: recipients.length,
      })
      .where(eq(AnnouncementsTable.id, announcement.id)),
    ...inserts,
  ]);
}

export async function finishAnnouncementSend(
  db: DB,
  id: number,
  token: string,
) {
  const [row] = await db
    .update(AnnouncementsTable)
    .set({ status: "sent", sentAt: new Date() })
    .where(
      and(
        eq(AnnouncementsTable.id, id),
        eq(AnnouncementsTable.sendClaimToken, token),
      ),
    )
    .returning({ id: AnnouncementsTable.id });
  if (!row) throw new Error("Announcement send claim was lost; retry later.");
}

export async function findAnnouncementById(
  db: DB,
  id: number,
): Promise<Announcement | undefined> {
  const [row] = await db
    .select()
    .from(AnnouncementsTable)
    .where(eq(AnnouncementsTable.id, id))
    .limit(1);
  return row;
}

export async function countAnnouncements(db: DB): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)` })
    .from(AnnouncementsTable);
  return Number(row?.total ?? 0);
}

export async function listAnnouncements(
  db: DB,
  options: { offset?: number; limit?: number } = {},
): Promise<Announcement[]> {
  const { offset = 0, limit = 20 } = options;
  return await db
    .select()
    .from(AnnouncementsTable)
    .orderBy(
      sql`${AnnouncementsTable.createdAt} desc, ${AnnouncementsTable.id} desc`,
    )
    .limit(Math.min(limit, 100))
    .offset(offset);
}

// ==================== Delivery ====================

export interface AnnouncementRecipient {
  userId: string;
  email: string;
}

/**
 * 拉取全部未封禁用户（含 email），剔除已对 announcement 退订的用户。
 */
export async function listAnnouncementRecipients(
  db: DB,
): Promise<AnnouncementRecipient[]> {
  const rows = await db
    .select({
      userId: user.id,
      email: user.email,
    })
    .from(user)
    .where(
      and(
        ne(user.banned, true),
        sql`${user.email} != ''`,
        notInArray(
          user.id,
          db
            .select({ userId: EmailUnsubscriptionsTable.userId })
            .from(EmailUnsubscriptionsTable)
            .where(eq(EmailUnsubscriptionsTable.type, "announcement")),
        ),
      ),
    );

  return rows.map((r) => ({ userId: r.userId, email: r.email }));
}

export async function insertAnnouncementDeliveries(
  db: DB,
  announcementId: number,
  recipients: AnnouncementRecipient[],
): Promise<void> {
  if (recipients.length === 0) return;
  await db
    .insert(AnnouncementDeliveriesTable)
    .values(
      recipients.map((r) => ({
        announcementId,
        userId: r.userId,
        email: r.email,
        status: "pending" as const,
        attempts: 0,
      })),
    )
    .onConflictDoNothing();
}

export async function findAnnouncementDeliveries(
  db: DB,
  announcementId: number,
): Promise<AnnouncementDelivery[]> {
  return await db
    .select()
    .from(AnnouncementDeliveriesTable)
    .where(eq(AnnouncementDeliveriesTable.announcementId, announcementId));
}

export async function updateAnnouncementDeliveryStatus(
  db: DB,
  deliveryId: number,
  data: {
    status: AnnouncementDeliveryStatus;
    error?: string | null;
    attempts?: number;
  },
  claimToken?: string,
): Promise<void> {
  const [updated] = await db
    .update(AnnouncementDeliveriesTable)
    .set(data)
    .where(
      and(
        eq(AnnouncementDeliveriesTable.id, deliveryId),
        claimToken
          ? sql`exists (select 1 from ${AnnouncementsTable} where ${AnnouncementsTable.id} = ${AnnouncementDeliveriesTable.announcementId} and ${AnnouncementsTable.sendClaimToken} = ${claimToken})`
          : undefined,
      ),
    )
    .returning({ id: AnnouncementDeliveriesTable.id });
  if (claimToken && !updated)
    throw new Error("Announcement send claim was lost; retry later.");
}

export async function listAnnouncementDeliveries(
  db: DB,
  announcementId: number,
  options: {
    offset?: number;
    limit?: number;
    status?: AnnouncementDeliveryStatus;
  } = {},
): Promise<Array<AnnouncementDelivery & { userName: string | null }>> {
  const { offset = 0, limit = 20, status } = options;
  const conditions = [
    eq(AnnouncementDeliveriesTable.announcementId, announcementId),
  ];
  if (status) {
    conditions.push(eq(AnnouncementDeliveriesTable.status, status));
  }

  return await db
    .select({
      ...getDeliveryRowColumns(),
      userName: user.name,
    })
    .from(AnnouncementDeliveriesTable)
    .leftJoin(user, eq(AnnouncementDeliveriesTable.userId, user.id))
    .where(and(...conditions))
    .orderBy(sql`${AnnouncementDeliveriesTable.id} desc`)
    .limit(Math.min(limit, 100))
    .offset(offset);
}

export async function countAnnouncementDeliveries(
  db: DB,
  announcementId: number,
) {
  const rows = await db
    .select({
      status: AnnouncementDeliveriesTable.status,
      value: sql<number>`count(*)`,
    })
    .from(AnnouncementDeliveriesTable)
    .where(eq(AnnouncementDeliveriesTable.announcementId, announcementId))
    .groupBy(AnnouncementDeliveriesTable.status);

  const stats = { total: 0, pending: 0, sent: 0, failed: 0 };
  for (const row of rows) {
    stats.total += row.value;
    if (row.status === "pending") stats.pending += row.value;
    else if (row.status === "sent") stats.sent += row.value;
    else if (row.status === "failed") stats.failed += row.value;
  }
  return stats;
}

export async function resetAnnouncementDeliveriesToPending(
  db: DB,
  announcementId: number,
  userIds?: Array<string>,
): Promise<Array<{ userId: string; email: string }>> {
  const conditions = [
    eq(AnnouncementDeliveriesTable.announcementId, announcementId),
    ne(AnnouncementDeliveriesTable.status, "sent"),
  ];
  if (userIds && userIds.length > 0) {
    conditions.push(inArray(AnnouncementDeliveriesTable.userId, userIds));
  }

  const targets = await db
    .select({
      id: AnnouncementDeliveriesTable.id,
      userId: AnnouncementDeliveriesTable.userId,
      email: AnnouncementDeliveriesTable.email,
    })
    .from(AnnouncementDeliveriesTable)
    .where(and(...conditions));

  if (targets.length > 0) {
    await db
      .update(AnnouncementDeliveriesTable)
      .set({ status: "pending", error: null })
      .where(
        inArray(
          AnnouncementDeliveriesTable.id,
          targets.map((t) => t.id),
        ),
      );
  }

  return targets.map((t) => ({ userId: t.userId, email: t.email }));
}

// 空文件快照返回类型不导出；只作为内部列片段
function getDeliveryRowColumns() {
  return {
    id: AnnouncementDeliveriesTable.id,
    announcementId: AnnouncementDeliveriesTable.announcementId,
    userId: AnnouncementDeliveriesTable.userId,
    email: AnnouncementDeliveriesTable.email,
    status: AnnouncementDeliveriesTable.status,
    error: AnnouncementDeliveriesTable.error,
    attempts: AnnouncementDeliveriesTable.attempts,
    createdAt: AnnouncementDeliveriesTable.createdAt,
    updatedAt: AnnouncementDeliveriesTable.updatedAt,
  };
}
