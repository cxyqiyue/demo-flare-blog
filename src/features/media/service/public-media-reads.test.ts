import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAboutArticle } from "@/features/about/about.service";
import { ABOUT_RENDER_VERSION } from "@/features/about/render-version";
import {
  getSession,
  rewriteSessionAvatarResponse,
} from "@/features/auth/service/auth.service";
import {
  getRepliesByRootId,
  getRootCommentsByTarget,
} from "@/features/comments/comments.service";
import { DEFAULT_CONFIG } from "@/features/config/config.schema";
import { upsertSystemConfig } from "@/features/config/data/config.data";
import { getSiteConfig } from "@/features/config/service/config.service";
import { getApprovedFriendLinks } from "@/features/friend-links/friend-links.service";
import { getPublicMomentsPage } from "@/features/moments/moments.service";
import {
  AboutArticleTable,
  CommentsTable,
  FriendLinksTable,
  MediaTable,
  MomentsTable,
  user,
} from "@/lib/db/schema";
import { createNodeD1 } from "../../../../tests/node-d1";

const cache = vi.hoisted(() => new Map<string, unknown>());
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/features/cache/edge-cache.service", () => ({
  getVersionedJson: async (
    _context: unknown,
    namespace: string,
    _key: unknown,
    _schema: unknown,
    fetcher: () => Promise<unknown>,
  ) => {
    if (!cache.has(namespace)) cache.set(namespace, await fetcher());
    return cache.get(namespace);
  },
}));
vi.mock("@/features/subscription/service/subscription.service", () => ({}));
vi.mock("@/features/notification/service/notification.publisher", () => ({}));
vi.mock("@/lib/invalidate", () => ({
  purgeCDNCache: vi.fn(),
  purgeSiteCDNCache: vi.fn(),
}));

let storage: ReturnType<typeof createNodeD1>;
const direct =
  "https://cdn.discordapp.com/attachments/channel/photo.png?expired=true";
const controlled = "/media/file/discord/123";
const content = {
  type: "doc",
  content: [{ type: "image", attrs: { src: direct, alt: "Photo" } }],
};
function context() {
  return {
    db: storage.db,
    env: {
      DOMAIN: "blog.test",
      ADMIN_EMAIL: "owner@blog.test",
      BETTER_AUTH_URL: "https://blog.test",
      BETTER_AUTH_SECRET: "test-only-secret",
      GITHUB_CLIENT_ID: "test-client",
      GITHUB_CLIENT_SECRET: "test-secret",
    } as Env,
    executionCtx: { waitUntil: vi.fn() } as unknown as ExecutionContext,
  };
}

beforeEach(async () => {
  storage = createNodeD1();
  cache.clear();
  await storage.db.insert(user).values({
    id: "owner",
    name: "Owner",
    email: "owner@blog.test",
    image: direct,
  });
  await storage.db.insert(MediaTable).values({
    provider: "discord",
    key: "123",
    url: direct,
    fileName: "photo.png",
    mimeType: "image/png",
    sizeInBytes: 5,
  });
  await storage.db
    .insert(MomentsTable)
    .values({ id: 1, content: null, images: [direct], authorUserId: "owner" });
});
afterEach(() => {
  storage.close();
  vi.restoreAllMocks();
});

describe("registered Media across public read surfaces", () => {
  it("rewrites cached Moment images and avatars without changing stored or cached content", async () => {
    for (let iteration = 0; iteration < 2; iteration += 1) {
      const page = await getPublicMomentsPage(context(), {
        offset: 0,
        limit: 10,
      });
      expect(page.items[0].images).toEqual([controlled]);
      expect(page.items[0].author?.image).toBe(controlled);
      expect(page.items[0].createdAt).toBeInstanceOf(Date);
    }
    expect(
      (cache.get("moments:page") as { items: { images: string[] }[] }).items[0]
        .images,
    ).toEqual([direct]);
    expect((await storage.db.select().from(MomentsTable))[0].images).toEqual([
      direct,
    ]);
  });

  it("rewrites visible Comment images and avatars after deleted Comment redaction", async () => {
    await storage.db.insert(CommentsTable).values([
      { id: 1, momentId: 1, content, status: "published", userId: "owner" },
      { id: 2, momentId: 1, content, status: "deleted", userId: "owner" },
      {
        id: 3,
        rootId: 2,
        momentId: 1,
        content,
        status: "published",
        userId: "owner",
      },
    ]);
    const page = await getRootCommentsByTarget(context(), {
      momentId: 1,
      offset: 0,
      limit: 10,
    });
    const visible = page.items.find((item) => item.id === 1);
    expect(JSON.stringify(visible?.content)).toContain(controlled);
    expect(visible?.user?.image).toBe(controlled);
    const deleted = page.items.find((item) => item.id === 2);
    expect(deleted?.user).toBeNull();
    expect(JSON.stringify(deleted?.content)).not.toContain("photo");
    const replies = await getRepliesByRootId(context(), {
      momentId: 1,
      rootId: 2,
      offset: 0,
      limit: 10,
    });
    expect(replies.items[0].user?.image).toBe(controlled);
    expect((await storage.db.select().from(CommentsTable))[0].content).toEqual(
      content,
    );
  });

  it("rewrites session avatar and cached About HTML while retaining editable URLs", async () => {
    const session = {
      user: { id: "owner", email: "owner@blog.test", image: direct },
    };
    const result = await getSession({
      ...context(),
      session,
    } as unknown as Parameters<typeof getSession>[0]);
    expect(result?.user.image).toBe(controlled);
    expect(session.user.image).toBe(direct);
    const response = Response.json(session, {
      headers: {
        "set-cookie": "session=fixture; HttpOnly",
        "cache-control": "private, no-store",
      },
    });
    const browserResponse = await rewriteSessionAvatarResponse(
      context(),
      response,
    );
    expect(((await browserResponse.json()) as typeof session).user.image).toBe(
      controlled,
    );
    expect(browserResponse.headers.get("set-cookie")).toBe(
      "session=fixture; HttpOnly",
    );
    expect(browserResponse.headers.get("cache-control")).toBe(
      "private, no-store",
    );
    expect(((await response.json()) as typeof session).user.image).toBe(direct);
    const html = '<p><img src="' + direct + '"></p>';
    await storage.db.insert(AboutArticleTable).values({
      title: "About",
      markdown: "![Photo](" + direct + ")",
      renderedHtml: html,
      renderVersion: ABOUT_RENDER_VERSION,
    });
    const about = await getAboutArticle(context());
    expect(about?.renderedHtml).toContain(controlled);
    expect(about?.markdown).toContain(direct);
    expect(
      (await storage.db.select().from(AboutArticleTable))[0].renderedHtml,
    ).toBe(html);
  });

  it("rewrites approved Friend Link media without exposing private fields", async () => {
    await upsertSystemConfig(storage.db, {
      ...DEFAULT_CONFIG,
      site: { ...DEFAULT_CONFIG.site, theme: { flare: { homeBg: direct } } },
    });
    expect((await getSiteConfig(context())).theme.flare.homeBg).toBe(
      controlled,
    );
    await storage.db.insert(FriendLinksTable).values({
      siteName: "Friend",
      siteUrl: "https://friend.test",
      logoUrl: direct,
      userId: "owner",
      status: "approved",
      contactEmail: "hidden@friend.test",
    });
    const links = await getApprovedFriendLinks(context());
    expect(links[0].logoUrl).toBe(controlled);
    expect(links[0].user?.image).toBe(controlled);
    expect(JSON.stringify(links)).not.toContain("hidden@friend.test");
    await storage.db
      .update(user)
      .set({ image: "https://new.test/avatar.png", name: "Updated owner" })
      .where(eq(user.id, "owner"));
    const refreshed = await getApprovedFriendLinks(context());
    expect(refreshed[0].user?.image).toBe("https://new.test/avatar.png");
    await getPublicMomentsPage(context(), { offset: 0, limit: 10 });
    await storage.db
      .update(user)
      .set({ image: "https://new.test/next.png" })
      .where(eq(user.id, "owner"));
    const moments = await getPublicMomentsPage(context(), {
      offset: 0,
      limit: 10,
    });
    expect(moments.items[0].author?.image).toBe("https://new.test/next.png");
    expect(moments.items[0].author?.name).toBe("Updated owner");
  });
});
