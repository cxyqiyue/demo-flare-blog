import { and, desc, eq, sql } from "drizzle-orm";
import { Feed } from "feed";
import { publicPostTitle, publicPostSummary, publicPostSlug, publicPostPublishedAt, publicPostUpdatedAt } from "@/features/posts/data/public-snapshot";
import type { SiteConfig } from "@/features/config/config.schema";
import * as ConfigService from "@/features/config/service/config.service";
import { convertToPlainText } from "@/features/posts/utils/content";
import { getDb } from "@/lib/db";
import { PostsTable } from "@/lib/db/schema";
import { serverEnv } from "@/lib/env/server.env";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function getPublicFeedEmail(social: SiteConfig["social"]) {
  const emailUrl = social.find((link) => link.platform === "email")?.url.trim();

  if (!emailUrl) return undefined;

  const rawAddress = emailUrl
    .replace(/^mailto:/i, "")
    .split("?")[0]
    ?.trim();

  if (!rawAddress) return undefined;

  let address: string;
  try {
    address = decodeURIComponent(rawAddress);
  } catch {
    return undefined;
  }
  return EMAIL_PATTERN.test(address) ? address : undefined;
}

export async function buildFeed(env: Env, executionCtx: ExecutionContext) {
  const db = getDb(env);
  const siteConfig = await ConfigService.getSiteConfig({
    env,
    db,
    executionCtx,
  });
  const posts = await db
    .select({
      id: PostsTable.id,
      title: publicPostTitle,
      summary: publicPostSummary,
      contentJson: PostsTable.publicContentJson,
      slug: publicPostSlug,
      publishedAt: publicPostPublishedAt,
      updatedAt: publicPostUpdatedAt,
    })
    .from(PostsTable)
    .where(
      and(
        eq(PostsTable.status, "published"),
        eq(PostsTable.visibility, "public"),
        sql`date(${publicPostPublishedAt}, 'unixepoch') <= date('now')`,
      ),
    )
    .orderBy(desc(publicPostPublishedAt))
    .limit(100);
  const { DOMAIN } = serverEnv(env);
  const year = new Date().getFullYear();
  const feedAuthor = {
    name: siteConfig.author,
    email: getPublicFeedEmail(siteConfig.social),
    link: `https://${DOMAIN}/`,
  };

  const feed = new Feed({
    title: siteConfig.title,
    description: siteConfig.description,
    id: `https://${DOMAIN}/`,
    link: `https://${DOMAIN}/`,
    favicon: `https://${DOMAIN}/favicon.ico`,
    copyright: `All rights reserved ${year}, ${siteConfig.author}`,
    generator: siteConfig.title,
    author: feedAuthor,
  });

  posts.forEach((post) => {
    feed.addItem({
      title: post.title,
      id: post.id.toString(),
      link: `https://${DOMAIN}/post/${encodeURIComponent(post.slug)}`,
      description: post.summary ?? "",
      content: convertToPlainText(post.contentJson),
      author: [feedAuthor],
      date: post.publishedAt ?? post.updatedAt,
    });
  });

  return feed;
}
