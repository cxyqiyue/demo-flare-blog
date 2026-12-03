import { beforeEach, describe, expect, it, vi } from "vitest";

const services = vi.hoisted(() => ({
  approveFriendLink: vi.fn(),
  rejectFriendLink: vi.fn(),
  updateFriendLink: vi.fn(),
}));
vi.mock("@/features/friend-links/friend-links.service", () => services);

import { friendLinksUpdateTool } from "./friend-links-update.tool";

const existing = {
  id: 42,
  siteName: "Original",
  siteUrl: "https://original.example",
  description: null,
  logoUrl: null,
  contactEmail: null,
  status: "pending" as const,
  rejectionReason: null,
  userId: "submitter",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};
let current: Omit<typeof existing, "status"> & {
  status: "pending" | "approved" | "rejected";
} = { ...existing };
const context = {} as never;

describe("MCP friend-link mixed field and moderation updates", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    current = { ...existing };
    services.updateFriendLink.mockImplementation(async (_context, updates) => {
      current = { ...current, ...updates };
      return { data: { ...current }, error: null };
    });
    services.approveFriendLink.mockImplementation(async () => {
      current = { ...current, status: "approved" };
      return { data: { ...current }, error: null };
    });
    services.rejectFriendLink.mockImplementation(
      async (_context, { rejectionReason }) => {
        current = {
          ...current,
          status: "rejected",
          rejectionReason: rejectionReason ?? null,
        };
        return { data: { ...current }, error: null };
      },
    );
  });

  it("applies fields before approval and returns the final approved DTO", async () => {
    const result = await friendLinksUpdateTool.handler(
      { id: 42, siteName: "Renamed", status: "approved" },
      context,
    );
    expect(services.updateFriendLink).toHaveBeenCalledWith(context, {
      id: 42,
      siteName: "Renamed",
    });
    expect(services.approveFriendLink).toHaveBeenCalledWith(context, {
      id: 42,
    });
    expect(services.updateFriendLink.mock.invocationCallOrder[0]).toBeLessThan(
      services.approveFriendLink.mock.invocationCallOrder[0],
    );
    expect(result).toMatchObject({
      structuredContent: {
        id: 42,
        siteName: "Renamed",
        status: "approved",
        userName: null,
      },
    });
  });

  it("applies fields before rejection and forwards rejectionReason", async () => {
    const result = await friendLinksUpdateTool.handler(
      {
        id: 42,
        description: "Updated",
        status: "rejected",
        rejectionReason: "Verified",
      },
      context,
    );
    expect(services.updateFriendLink).toHaveBeenCalledWith(context, {
      id: 42,
      description: "Updated",
    });
    expect(services.rejectFriendLink).toHaveBeenCalledWith(context, {
      id: 42,
      rejectionReason: "Verified",
    });
    expect(services.updateFriendLink.mock.invocationCallOrder[0]).toBeLessThan(
      services.rejectFriendLink.mock.invocationCallOrder[0],
    );
    expect(result).toMatchObject({
      structuredContent: {
        id: 42,
        description: "Updated",
        status: "rejected",
        rejectionReason: "Verified",
      },
    });
  });

  it("does not change moderation status when field updates fail", async () => {
    services.updateFriendLink.mockResolvedValue({
      data: null,
      error: { reason: "NOT_FOUND" },
    });
    const result = await friendLinksUpdateTool.handler(
      { id: 42, siteName: "Renamed", status: "approved" },
      context,
    );
    expect(services.approveFriendLink).not.toHaveBeenCalled();
    expect(services.rejectFriendLink).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      isError: true,
      content: [{ type: "text", text: "Friend link 42 not found" }],
    });
  });
});
