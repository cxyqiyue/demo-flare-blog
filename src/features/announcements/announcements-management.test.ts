import { afterEach, describe, expect, it, vi } from "vitest";

// Management service tests use real local D1; sending mail is outside this boundary.
vi.mock("./send-announcement", () => ({ sendClaimedAnnouncement: vi.fn() }));

import {
  AnnouncementDeliveriesTable,
  AnnouncementsTable,
  user,
} from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";
import * as Service from "./announcements.service";
import * as Data from "./data/announcements.data";

let storage: ReturnType<typeof createNodeD1> | undefined;
afterEach(() => {
  storage?.close();
  storage = undefined;
});
function setup() {
  storage = createNodeD1();
  return {
    db: storage.db,
    env: {} as Env,
    executionCtx: {} as ExecutionContext,
  };
}

describe("announcement management page boundaries", () => {
  it.each([
    0, 50, 51,
  ])("returns a real total and stable pages for %i announcements", async (count) => {
    const context = setup();
    for (let start = 0; start < count; start += 20) {
      await context.db.insert(AnnouncementsTable).values(
        Array.from({ length: Math.min(20, count - start) }, (_, i) => ({
          title: "Post " + (start + i),
          subject: "Subject",
          bodyHtml: "<p>Body</p>",
        })),
      );
    }
    const first = await Service.listAnnouncements(context, {
      offset: 0,
      limit: 50,
    });
    const second = await Service.listAnnouncements(context, {
      offset: 50,
      limit: 50,
    });
    expect(first.total).toBe(count);
    expect(second.total).toBe(count);
    expect(first.items).toHaveLength(Math.min(count, 50));
    expect(second.items).toHaveLength(Math.max(0, count - 50));
    const ids = [...first.items, ...second.items].map((item) => item.id);
    expect(new Set(ids).size).toBe(count);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
  });

  it.each([
    100, 101,
  ])("makes all %i deliveries reachable and counts filtered results", async (count) => {
    const context = setup();
    const created = await Service.createAnnouncement(context, {
      title: "Title",
      subject: "Subject",
      bodyHtml: "Body",
    });
    const id = created.data!.id;
    for (let start = 0; start < count; start += 20) {
      const rows = Array.from(
        { length: Math.min(20, count - start) },
        (_, i) => ({
          id: "u-" + (start + i),
          name: "User " + (start + i),
          email: "u" + (start + i) + "@example.test",
        }),
      );
      await context.db.insert(user).values(rows);
      await context.db.insert(AnnouncementDeliveriesTable).values(
        rows.map((row, i) => ({
          announcementId: id,
          userId: row.id,
          email: row.email,
          status:
            (start + i) % 2 === 0 ? ("failed" as const) : ("sent" as const),
        })),
      );
    }
    const first = await Service.listAnnouncementDeliveries(context, {
      announcementId: id,
      offset: 0,
      limit: 100,
    });
    const second = await Service.listAnnouncementDeliveries(context, {
      announcementId: id,
      offset: 100,
      limit: 100,
    });
    expect(first.total).toBe(count);
    expect(second.total).toBe(count);
    expect(first.items).toHaveLength(100);
    expect(second.items).toHaveLength(count - 100);
    expect(
      new Set([...first.items, ...second.items].map((item) => item.id)).size,
    ).toBe(count);
    const failed = await Service.listAnnouncementDeliveries(context, {
      announcementId: id,
      status: "failed",
      limit: 100,
    });
    expect(failed.total).toBe(Math.ceil(count / 2));
    expect(failed.items.every((item) => item.status === "failed")).toBe(true);
  });

  it("distinguishes an active send claim from a missing announcement and deletes after release", async () => {
    const context = setup();
    const created = await Service.createAnnouncement(context, {
      title: "Title",
      subject: "Subject",
      bodyHtml: "Body",
    });
    const id = created.data!.id;
    const claimed = await Data.claimAnnouncementSend(context.db, id, "draft");
    expect(claimed?.sendClaimToken).toBeTruthy();
    const blocked = await Service.deleteAnnouncement(context, { id });
    expect(blocked.error?.reason).toBe("ANNOUNCEMENT_BUSY");
    expect(await Data.findAnnouncementById(context.db, id)).toBeDefined();
    await Data.releaseAnnouncementSendClaim(
      context.db,
      id,
      claimed!.sendClaimToken!,
    );
    expect(
      (await Service.deleteAnnouncement(context, { id })).data?.success,
    ).toBe(true);
    expect(
      (await Service.deleteAnnouncement(context, { id })).error?.reason,
    ).toBe("ANNOUNCEMENT_NOT_FOUND");
  });
});
