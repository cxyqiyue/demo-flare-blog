import { sql } from "drizzle-orm";
import {
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth.table";
import { createdAt, updatedAt } from "./helper";
import { MomentsTable } from "./moments.table";

export const BlogSubscriptionsTable = sqliteTable("blog_subscriptions", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  createdAt,
  updatedAt,
});

export const PostNotificationsTable = sqliteTable("post_notifications", {
  postId: integer("post_id").primaryKey(),
  contentHash: text("content_hash").notNull().default(""),
  sentAt: integer("sent_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export const MomentNotificationsTable = sqliteTable("moment_notifications", {
  momentId: integer("moment_id")
    .primaryKey()
    .references(() => MomentsTable.id, { onDelete: "cascade" }),
  contentHash: text("content_hash").notNull(),
  sentAt: integer("sent_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
});

export const SubscriptionDeliveriesTable = sqliteTable(
  "subscription_deliveries",
  {
    contentType: text("content_type", {
      enum: ["article", "moment"],
    }).notNull(),
    contentId: integer("content_id").notNull(),
    contentHash: text("content_hash").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    status: text("status", { enum: ["pending", "queued"] })
      .notNull()
      .default("pending"),
    claimToken: text("claim_token"),
    claimUntil: integer("claim_until", { mode: "timestamp" }),
    attempts: integer("attempts").notNull().default(0),
    createdAt,
    updatedAt,
  },
  (table) => [
    primaryKey({
      columns: [
        table.contentType,
        table.contentId,
        table.contentHash,
        table.userId,
      ],
    }),
  ],
);

export type BlogSubscription = typeof BlogSubscriptionsTable.$inferSelect;
export type PostNotification = typeof PostNotificationsTable.$inferSelect;
export type MomentNotification = typeof MomentNotificationsTable.$inferSelect;
