import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FriendLinkStatus } from "@/lib/db/schema";
const mocks = vi.hoisted(() => ({ find: vi.fn(), transition: vi.fn(), notify: vi.fn(), update: vi.fn() }));
vi.mock("./data/friend-links.data", () => ({ findFriendLinkById: mocks.find, transitionFriendLinkStatus: mocks.transition, updateFriendLink: mocks.update }));
vi.mock("@/features/notification/service/notification.publisher", () => ({ publishNotificationEvent: mocks.notify }));
vi.mock("@/features/cache/cache.service", () => ({ bumpVersion: vi.fn() }));
vi.mock("@/features/cache/edge-cache.service", () => ({}));
vi.mock("@/lib/invalidate", () => ({ purgeCDNCache: vi.fn() }));
vi.mock("@/lib/env/server.env", () => ({ serverEnv: () => ({ DOMAIN: "blog.example" }) }));
import { approveFriendLink, rejectFriendLink, updateFriendLink } from "./friend-links.service";
const context = { db: {}, env: {}, executionCtx: { waitUntil: vi.fn() } } as unknown as Parameters<typeof approveFriendLink>[0];
beforeEach(() => vi.clearAllMocks());
describe("friend-link moderation transitions", () => {
  it.each(["approved", "rejected"] as const)("sends only one notification for parallel and repeated %s requests", async (target) => {
    let status: FriendLinkStatus = "pending";
    const row = () => ({ id: 3, status, siteName: "Site", siteUrl: "https://site.example", contactEmail: "user@example.com" });
    mocks.find.mockImplementation(async () => row());
    mocks.transition.mockImplementation(async (_db, _id, next: FriendLinkStatus) => { if (status === next) return undefined; status = next; return row(); });
    const action = target === "approved" ? approveFriendLink : rejectFriendLink;
    const results = await Promise.all([action(context, { id: 3 }), action(context, { id: 3 })]);
    expect(results.every(result => !result.error)).toBe(true);
    await action(context, { id: 3 });
    expect(mocks.notify).toHaveBeenCalledOnce();
  });
  it("keeps explicit blank optional fields in the update payload", async () => {
    mocks.find.mockResolvedValue({ id: 3, status: "pending" }); mocks.update.mockResolvedValue({ id: 3, description: "", logoUrl: "", contactEmail: "" });
    await updateFriendLink(context, { id: 3, description: "", logoUrl: "", contactEmail: "" });
    expect(mocks.update).toHaveBeenCalledWith(context.db, 3, { description: "", logoUrl: "", contactEmail: "" });
  });
});
