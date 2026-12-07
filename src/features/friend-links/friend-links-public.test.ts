import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import * as EdgeCacheService from "@/features/cache/edge-cache.service";
import type { CacheKey } from "@/features/cache/types";
import { user } from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";
import * as Repo from "./data/friend-links.data";
import {
  FRIEND_LINKS_CACHE_KEYS,
  PublicFriendLinkSchema,
} from "./friend-links.schema";
import * as Service from "./friend-links.service";

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/features/cache/cache.service", () => ({
  getVersion: vi.fn(async () => "v1"),
  bumpVersion: vi.fn(async () => undefined),
}));
vi.mock("@/features/notification/service/notification.publisher", () => ({
  publishNotificationEvent: vi.fn(),
}));
vi.mock("@/lib/invalidate", () => ({ purgeCDNCache: vi.fn() }));

let storage: ReturnType<typeof createNodeD1>;
let cached: Map<string, Response>;
let background: Promise<unknown>[];
let approved: Awaited<ReturnType<typeof Repo.insertFriendLink>>;
function context() {
  return {
    db: storage.db,
    env: {} as Env,
    executionCtx: {
      waitUntil: (task: Promise<unknown>) => background.push(task),
    } as unknown as ExecutionContext,
  };
}
async function cacheUrl(key: CacheKey) {
  const cache = (caches as unknown as { default: Cache }).default;
  const match = vi.spyOn(cache, "match");
  await EdgeCacheService.getJson(context(), key, z.null(), async () => null);
  return (match.mock.calls.at(-1)![0] as Request).url;
}
function expectedLink() {
  return {
    id: approved.id,
    siteName: approved.siteName,
    siteUrl: approved.siteUrl,
    description: approved.description,
    logoUrl: approved.logoUrl,
    user: { image: "/owner-avatar.png" },
  };
}
function expectPublicOnly(value: unknown) {
  const serialized = JSON.stringify(value);
  for (const field of [
    "contactEmail",
    "rejectionReason",
    "userId",
    "createdAt",
    "updatedAt",
    "status",
  ]) {
    expect(serialized).not.toContain('"' + field + '"');
  }
  expect(serialized).not.toContain("applicant@example.com");
  expect(serialized).not.toContain("private moderation note");
  expect(serialized).not.toContain("owner-account-id");
}
beforeEach(async () => {
  storage = createNodeD1();
  cached = new Map();
  background = [];
  vi.stubGlobal("caches", {
    default: {
      match: async (request: Request) => cached.get(request.url)?.clone(),
      put: async (request: Request, response: Response) => {
        cached.set(request.url, response.clone());
      },
    },
  });
  await storage.db.insert(user).values({
    id: "owner-account-id",
    name: "Owner",
    email: "owner@example.com",
    image: "/owner-avatar.png",
  });
  approved = await Repo.insertFriendLink(storage.db, {
    siteName: "Public site",
    siteUrl: "https://public.example",
    description: "Public description",
    logoUrl: "",
    contactEmail: "applicant@example.com",
    rejectionReason: "private moderation note",
    userId: "owner-account-id",
    status: "approved",
  });
  await Repo.insertFriendLink(storage.db, {
    siteName: "Pending site",
    siteUrl: "https://pending.example",
    contactEmail: "pending@example.com",
    userId: "owner-account-id",
    status: "pending",
  });
});
afterEach(async () => {
  await Promise.all(background);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  storage.close();
});

describe("public Friend Link data boundary", () => {
  it("projects only approved card fields from the database", async () => {
    const rows = await Repo.getApprovedFriendLinks(storage.db);
    expect(rows).toEqual([expectedLink()]);
    expectPublicOnly(rows);
  });

  it("returns and stores safe cache-miss data suitable for anonymous SSR serialization", async () => {
    const links = await Service.getApprovedFriendLinks(context());
    await Promise.all(background);
    expect(links).toEqual([expectedLink()]);
    expectPublicOnly(links);
    const response = cached.get(
      await cacheUrl(FRIEND_LINKS_CACHE_KEYS.approvedList("v1")),
    );
    expect(response).toBeDefined();
    expectPublicOnly(await response!.clone().json());
  });

  it("sanitizes cached legacy management rows including nested account identifiers", async () => {
    const legacy = {
      ...approved,
      user: {
        id: "owner-account-id",
        name: "Owner",
        image: "/owner-avatar.png",
        email: "owner@example.com",
      },
    };
    cached.set(
      await cacheUrl(FRIEND_LINKS_CACHE_KEYS.approvedList("v1")),
      Response.json([legacy]),
    );
    const fetcher = vi.spyOn(Repo, "getApprovedFriendLinks");
    const links = await Service.getApprovedFriendLinks(context());
    expect(fetcher).not.toHaveBeenCalled();
    expect(links).toEqual([expectedLink()]);
    expectPublicOnly(links);
    expect(links[0]?.user).toEqual({ image: "/owner-avatar.png" });
  });

  it("does not reuse the previous public cache key", async () => {
    cached.set(
      await cacheUrl(["friend-links", "approved", "v1"]),
      Response.json([{ ...approved, siteName: "OLD PRIVATE-SHAPED CACHE" }]),
    );
    const links = await Service.getApprovedFriendLinks(context());
    expect(links).toEqual([expectedLink()]);
    expectPublicOnly(links);
  });

  it("filters extra fetcher fields before either returning or caching them", async () => {
    const overbroad = {
      ...approved,
      user: {
        id: "owner-account-id",
        name: "Owner",
        image: "/owner-avatar.png",
      },
    };
    vi.spyOn(Repo, "getApprovedFriendLinks").mockResolvedValueOnce([overbroad]);
    const links = await Service.getApprovedFriendLinks(context());
    await Promise.all(background);
    expect(links).toEqual([expectedLink()]);
    expectPublicOnly(links);
    const response = cached.get(
      await cacheUrl(FRIEND_LINKS_CACHE_KEYS.approvedList("v1")),
    );
    expectPublicOnly(await response!.clone().json());
  });

  it("keeps contact and moderation fields available to management and the submitter", async () => {
    const managed = await Repo.getAllFriendLinks(storage.db, {
      status: "approved",
    });
    expect(managed[0]).toMatchObject({
      contactEmail: "applicant@example.com",
      rejectionReason: "private moderation note",
      userId: "owner-account-id",
    });
    const own = await Service.getMyFriendLinks({
      ...context(),
      session: { user: { id: "owner-account-id" } },
    } as unknown as Parameters<typeof Service.getMyFriendLinks>[0]);
    expect(own).toHaveLength(2);
    expect(own.find((link) => link.id === approved.id)?.contactEmail).toBe(
      "applicant@example.com",
    );
  });

  it("does not require management-only fields in public card props", () => {
    expect(PublicFriendLinkSchema.parse(expectedLink())).toEqual(
      expectedLink(),
    );
  });
});
