import type { JSONContent } from "@tiptap/react";
import { eq } from "drizzle-orm";
import { blogConfig } from "@/blog.config";
import type { SubscriptionConfig } from "@/features/config/config.schema";
import * as ConfigRepo from "@/features/config/data/config.data";
import { resolveSystemConfig } from "@/features/config/service/config.service";
import type { ContentDeliveryAccess } from "@/features/notification/notification.schema";
import {
  canDeliverContent,
  captureContentDeliveryAccess,
  deliveryHash,
} from "@/features/notification/service/content-delivery-access";
import { convertToPlainText } from "@/features/posts/utils/content";
import { calculatePostHash } from "@/features/posts/utils/sync";
import { PostsTable } from "@/lib/db/schema";
import { serverEnv } from "@/lib/env/server.env";
import { err, ok } from "@/lib/errors";
import { m } from "@/paraglide/messages";
import * as SubscriptionData from "../data/subscription.data";
import type {
  BlogSubscriptionStatus,
  ToggleBlogSubscriptionInput,
} from "../subscription.schema";
import { renderSubscriptionEmail } from "../utils/template";

export async function getSubscriptionStatus(
  context: DbContext & { session: Session },
): Promise<BlogSubscriptionStatus> {
  const row = await SubscriptionData.getBlogSubscription(
    context.db,
    context.session.user.id,
  );
  return {
    available: SubscriptionData.hasUsableEmail(context.session.user.email),
    subscribed: !!row,
  };
}

export async function toggleSubscription(
  context: DbContext & { session: Session },
  input: ToggleBlogSubscriptionInput,
) {
  const userId = context.session.user.id;

  if (
    input.enabled &&
    !SubscriptionData.hasUsableEmail(context.session.user.email)
  ) {
    return err({ reason: "SUBSCRIPTION_REQUIRES_EMAIL" });
  }

  await SubscriptionData.setBlogSubscription(context.db, userId, input.enabled);
  return ok({ success: true, subscribed: input.enabled });
}

interface NotifiablePost {
  id: number;
  title: string;
  slug: string;
  contentHash?: string;
  publicationGeneration?: number;
}

const QUEUE_BATCH_SIZE = 10;

export async function notifySubscribersOfNewPost(
  context: DbContext,
  post: NotifiablePost,
) {
  const deliveryAccess = await captureContentDeliveryAccess(context.db, {
    postId: post.id,
  });
  if (
    !deliveryAccess ||
    deliveryAccess.kind !== "post" ||
    !(await canDeliverContent(context, deliveryAccess, { publicOnly: true }))
  )
    return ok({ recipients: 0, skipped: true });
  const current = await context.db.query.PostsTable.findFirst({
    where: eq(PostsTable.id, post.id),
    with: { postTags: { columns: { tagId: true } } },
  });
  if (
    !current ||
    current.publicContentJson == null ||
    current.title !== post.title ||
    current.slug !== post.slug ||
    current.publicationGeneration !== deliveryAccess.publicationGeneration ||
    (post.publicationGeneration != null &&
      current.publicationGeneration !== post.publicationGeneration)
  )
    return ok({ recipients: 0, skipped: true });
  const contentHash = await calculatePostHash({
    ...current,
    contentJson: current.publicContentJson,
    tagIds: current.postTags.map((tag) => tag.tagId),
  });
  if (post.contentHash != null && post.contentHash !== contentHash)
    return ok({ recipients: 0, skipped: true });
  return notifySubscribers(context, {
    id: post.id,
    contentHash,
    contentType: "article",
    deliveryAccess,
    title: post.title,
    url: `https://${serverEnv(context.env).DOMAIN}/post/${encodeURIComponent(post.slug)}`,
    preview: "",
  });
}

export async function notifySubscribersOfUpdatedMoment(
  context: DbContext,
  moment: {
    id: number;
    content: JSONContent | null;
    images: string[];
    videoUrl: string | null;
  },
) {
  const contentHash = await hashContent({
    content: moment.content,
    images: moment.images,
    videoUrl: moment.videoUrl,
  });
  const deliveryAccess = await captureContentDeliveryAccess(context.db, {
    momentId: moment.id,
  });
  if (!deliveryAccess || deliveryAccess.contentHash !== contentHash)
    return ok({ recipients: 0, skipped: true });
  const preview = convertToPlainText(moment.content)
    .replaceAll(/\s+/g, " ")
    .trim()
    .slice(0, 500);
  const { DOMAIN, LOCALE } = serverEnv(context.env);

  return notifySubscribers(context, {
    id: moment.id,
    contentHash,
    contentType: "moment",
    deliveryAccess,
    title: m.subscription_email_moment_title({}, { locale: LOCALE }),
    url: `https://${DOMAIN}/moments?momentId=${moment.id}#moment-${moment.id}`,
    preview,
  });
}

interface NotifiableContent {
  id: number;
  contentHash: string;
  contentType: "article" | "moment";
  title: string;
  url: string;
  preview: string;
  deliveryAccess: ContentDeliveryAccess;
}

async function notifySubscribers(
  context: DbContext,
  content: NotifiableContent,
) {
  const config = resolveSystemConfig(
    await ConfigRepo.getSystemConfig(context.db),
  );
  const subscriptionConfig: SubscriptionConfig | undefined =
    config?.subscription;
  const allUsers = subscriptionConfig?.allUserNotifyEnabled ?? false;

  const isCurrentNotification =
    content.contentType === "article"
      ? await SubscriptionData.isPostNotificationCurrent(
          context.db,
          content.id,
          content.contentHash,
        )
      : await SubscriptionData.isMomentNotificationCurrent(
          context.db,
          content.id,
          content.contentHash,
        );
  if (isCurrentNotification) {
    console.log(
      JSON.stringify({
        event: "blog_subscription_notify_skipped",
        reason: "already_notified",
        contentId: content.id,
        contentType: content.contentType,
      }),
    );
    return ok({ recipients: 0, skipped: true });
  }

  const recipients = await SubscriptionData.listNotificationRecipients(
    context.db,
    { allUsers },
  );

  let sentCount = 0;

  if (recipients.length > 0) {
    const { LOCALE } = serverEnv(context.env);
    const siteName = config?.site?.title?.trim() || blogConfig.title;
    const contentType =
      content.contentType === "article"
        ? m.subscription_content_type_article({}, { locale: LOCALE })
        : m.subscription_content_type_moment({}, { locale: LOCALE });

    const { subject, html } = renderSubscriptionEmail({
      config: subscriptionConfig,
      vars: {
        contentType,
        contentTitle: content.title,
        contentUrl: content.url,
        contentPreview: content.preview,
        articleTitle: content.title,
        articleUrl: content.url,
        siteName,
      },
      fallbackSubject:
        content.contentType === "article"
          ? m.subscription_email_default_subject(
              { siteName },
              { locale: LOCALE },
            )
          : m.subscription_email_moment_default_subject(
              { siteName },
              { locale: LOCALE },
            ),
      fallbackBodyHtml:
        content.contentType === "article"
          ? buildFallbackBodyHtml(content.title, siteName, LOCALE)
          : buildMomentFallbackBodyHtml(content.preview, siteName, LOCALE),
    });

    for (let i = 0; i < recipients.length; i += QUEUE_BATCH_SIZE) {
      const batch = recipients.slice(i, i + QUEUE_BATCH_SIZE);
      const outcomes = await Promise.allSettled(
        batch.map(async (recipient) => {
          const key = {
            contentType: content.contentType,
            contentId: content.id,
            contentHash: content.contentHash,
            userId: recipient.id,
          };
          const claim = await SubscriptionData.claimSubscriptionDelivery(
            context.db,
            key,
            recipient.email,
          );
          if (claim.state === "queued") return 0;
          if (claim.state === "busy")
            throw new Error(
              "Subscription delivery is in progress; retry later.",
            );
          try {
            await context.env.QUEUE.send({
              type: "EMAIL",
              data: {
                version: 1,
                purpose: "subscription",
                to: claim.email,
                subject,
                html,
                subscriptionAccess: {
                  recipientUserId: recipient.id,
                  target: content.deliveryAccess,
                },
              },
            });
          } catch (error) {
            await SubscriptionData.finishSubscriptionDelivery(
              context.db,
              key,
              claim.token,
              false,
            );
            throw error;
          }
          // Queue acceptance and D1 are separate commits. A lost acknowledgement
          // or crash here can still duplicate mail; this is not exactly-once.
          const recorded = await SubscriptionData.finishSubscriptionDelivery(
            context.db,
            key,
            claim.token,
            true,
          );
          if (!recorded)
            throw new Error(
              "Subscription delivery claim expired; retry later.",
            );
          return 1;
        }),
      );
      for (const outcome of outcomes) {
        if (outcome.status === "fulfilled") sentCount += outcome.value;
      }
      const failure = outcomes.find((outcome) => outcome.status === "rejected");
      if (failure?.status === "rejected") throw failure.reason;
    }
  }

  if (content.contentType === "article") {
    await SubscriptionData.markPostNotified(
      context.db,
      content.id,
      content.contentHash,
    );
  } else {
    await SubscriptionData.markMomentNotified(
      context.db,
      content.id,
      content.contentHash,
    );
  }

  console.log(
    JSON.stringify({
      event: "blog_subscription_notify",
      contentId: content.id,
      contentType: content.contentType,
      mode: allUsers ? "all_users" : "subscribers_only",
      recipients: sentCount,
    }),
  );

  return ok({ recipients: sentCount, skipped: false });
}

async function hashContent(content: unknown): Promise<string> {
  return deliveryHash(content);
}

function buildFallbackBodyHtml(
  articleTitle: string,
  siteName: string,
  locale: "zh" | "en",
): string {
  const heading = m.subscription_email_default_heading({}, { locale });
  const body = m.subscription_email_default_body(
    { articleTitle: escapeHtml(articleTitle), siteName: escapeHtml(siteName) },
    { locale },
  );
  return [
    `<h2 style="margin:0 0 12px;font-size:18px;color:#222;">${heading}</h2>`,
    `<p style="margin:0;">${body}</p>`,
  ].join("");
}

function buildMomentFallbackBodyHtml(
  preview: string,
  siteName: string,
  locale: "zh" | "en",
): string {
  const heading = m.subscription_email_moment_default_heading({}, { locale });
  const body = m.subscription_email_moment_default_body(
    { siteName: escapeHtml(siteName) },
    { locale },
  );
  const previewHtml = preview
    ? `<p style="margin:12px 0 0;white-space:pre-wrap;">${escapeHtml(preview)}</p>`
    : "";
  return [
    `<h2 style="margin:0 0 12px;font-size:18px;color:#222;">${heading}</h2>`,
    `<p style="margin:0;">${body}</p>`,
    previewHtml,
  ].join("");
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
