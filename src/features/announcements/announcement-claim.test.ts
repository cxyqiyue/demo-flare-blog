import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnnouncementsTable, user } from "@/lib/db/schema";
import { createNodeD1 } from "../../../tests/node-d1";
import * as Service from "./announcements.service";
import * as Data from "./data/announcements.data";

const mail = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/features/email/service/email.service", () => ({
  sendEmail: mail.send,
}));
let storage: ReturnType<typeof createNodeD1> | undefined;
afterEach(() => {
  storage?.close();
  storage = undefined;
  vi.resetAllMocks();
});
async function setup() {
  storage = createNodeD1();
  for (const id of ["a", "b"])
    await storage.db
      .insert(user)
      .values({ id, name: id, email: `${id}@example.com`, banned: false });
  mail.send.mockResolvedValue({ data: { success: true }, error: null });
  const context = {
    db: storage.db,
    env: {} as Env,
    executionCtx: {} as ExecutionContext,
  };
  const created = await Service.createAnnouncement(context, {
    title: "Title",
    subject: "Subject",
    bodyHtml: "<p>Body</p>",
  });
  if (!created.data) throw new Error("missing announcement");
  return { ...context, id: created.data.id };
}

describe("announcement claims", () => {
  it("allows one initial send and blocks editing while a send is pending", async () => {
    const context = await setup();
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    mail.send.mockImplementationOnce(async () => {
      entered();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return { data: { success: true }, error: null };
    });
    const first = Service.sendAnnouncement(context, { id: context.id });
    await started;
    const duplicate = await Service.sendAnnouncement(context, {
      id: context.id,
    });
    expect(duplicate.error).not.toBeNull();
    const update = await Service.updateAnnouncement(context, {
      id: context.id,
      title: "Racing title",
    });
    expect(update.error).not.toBeNull();
    release();
    expect((await first).data?.sentCount).toBe(2);
    expect(mail.send).toHaveBeenCalledTimes(2);
    expect(
      (await Data.findAnnouncementById(context.db, context.id))?.title,
    ).toBe("Title");
  });

  it("resumes after a thrown send without resending the successful prefix or adding new recipients", async () => {
    const context = await setup();
    mail.send
      .mockResolvedValueOnce({ data: { success: true }, error: null })
      .mockRejectedValueOnce(new Error("SMTP unavailable"));
    await expect(
      Service.sendAnnouncement(context, { id: context.id }),
    ).rejects.toThrow("SMTP unavailable");
    await context.db
      .insert(user)
      .values({ id: "c", name: "c", email: "c@example.com", banned: false });
    const retry = await Service.sendAnnouncement(context, { id: context.id });
    expect(retry.data?.sentCount).toBe(1);
    expect(mail.send.mock.calls.map((call) => call[1].to)).toEqual([
      "a@example.com",
      "b@example.com",
      "b@example.com",
    ]);
    expect(
      await Data.findAnnouncementDeliveries(context.db, context.id),
    ).toHaveLength(2);
    expect(
      (await Data.findAnnouncementById(context.db, context.id))?.sendClaimToken,
    ).toBeNull();
  });

  it("serializes concurrent resends and keeps sent recipients untouched", async () => {
    const context = await setup();
    mail.send
      .mockResolvedValueOnce({ data: { success: true }, error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { reason: "SEND_FAILED", message: "offline" },
      });
    await Service.sendAnnouncement(context, { id: context.id });
    const results = await Promise.all([
      Service.resendAnnouncement(context, { id: context.id }),
      Service.resendAnnouncement(context, { id: context.id }),
    ]);
    expect(results.filter((result) => result.data?.resent === 1)).toHaveLength(
      1,
    );
    expect(mail.send.mock.calls.map((call) => call[1].to)).toEqual([
      "a@example.com",
      "b@example.com",
      "b@example.com",
    ]);
  });

  it("recovers an abandoned lease and rejects its old owner", async () => {
    const context = await setup();
    const old = await Data.claimAnnouncementSend(
      context.db,
      context.id,
      "draft",
    );
    await context.db
      .update(AnnouncementsTable)
      .set({ sendClaimUntil: new Date(0) })
      .where(eq(AnnouncementsTable.id, context.id));
    const current = await Data.claimAnnouncementSend(
      context.db,
      context.id,
      "draft",
    );
    expect(current?.sendClaimToken).not.toBe(old?.sendClaimToken);
    await expect(
      Data.renewAnnouncementSendClaim(
        context.db,
        context.id,
        old!.sendClaimToken!,
      ),
    ).rejects.toThrow("claim was lost");
    await Data.releaseAnnouncementSendClaim(
      context.db,
      context.id,
      old!.sendClaimToken!,
    );
    expect(
      (await Data.findAnnouncementById(context.db, context.id))?.sendClaimToken,
    ).toBe(current?.sendClaimToken);
    await expect(
      Data.initializeAnnouncementRecipients(context.db, old!),
    ).rejects.toThrow();
    expect(
      await Data.findAnnouncementDeliveries(context.db, context.id),
    ).toHaveLength(0);
    await Data.initializeAnnouncementRecipients(context.db, current!);
    const [delivery] = await Data.findAnnouncementDeliveries(
      context.db,
      context.id,
    );
    await expect(
      Data.updateAnnouncementDeliveryStatus(
        context.db,
        delivery.id,
        { status: "sent" },
        old!.sendClaimToken!,
      ),
    ).rejects.toThrow("claim was lost");
    expect(
      (await Data.findAnnouncementDeliveries(context.db, context.id)).every(
        (item) => item.status === "pending",
      ),
    ).toBe(true);
  });
});
