// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Announcement, AnnouncementDelivery } from "@/lib/db/schema";

// These component tests render 50 real management rows and their mutations.
// Keep the larger budget local rather than weakening the suite-wide timeout.
vi.setConfig({ testTimeout: 15000 });

const probe = vi.hoisted(() => ({
  name: "flare",
  list: vi.fn(),
  deliveries: vi.fn(),
  remove: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return probe.name === "flare";
  },
  get isFuwari() {
    return probe.name === "fuwari";
  },
}));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("@/features/announcements/api/announcements.admin.api", () => ({
  listAnnouncementsFn: probe.list,
  listAnnouncementDeliveriesFn: probe.deliveries,
  deleteAnnouncementFn: probe.remove,
  createAnnouncementFn: vi.fn(),
  updateAnnouncementFn: vi.fn(),
  getAnnouncementDetailFn: vi.fn(),
  sendAnnouncementFn: vi.fn(),
  resendAnnouncementFn: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { success: probe.success, error: probe.error },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy(
    {},
    {
      get: (_, key) => (args?: object) =>
        String(key) + (args ? JSON.stringify(args) : ""),
    },
  ),
}));
vi.mock("@/components/ui/flare-dialog", () => ({
  FlareDialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
    open ? createElement("div", { role: "dialog" }, children) : null,
}));
vi.mock("@/components/ui/confirmation-modal", () => ({
  default: ({
    isOpen,
    onConfirm,
    confirmLabel,
    isLoading,
  }: {
    isOpen: boolean;
    onConfirm: () => void;
    confirmLabel: string;
    isLoading: boolean;
  }) =>
    isOpen
      ? createElement(
          "div",
          { role: "alertdialog" },
          createElement(
            "button",
            { onClick: onConfirm, disabled: isLoading },
            confirmLabel,
          ),
        )
      : null,
}));

import AnnouncementDeliveriesModal from "./announcement-deliveries-modal";
import { AnnouncementsTable } from "./announcements-table";

let entries: Announcement[] = [];
let deliveries: Array<AnnouncementDelivery & { userName: string }> = [];
const clients: QueryClient[] = [];
function seed(count: number) {
  entries = Array.from({ length: count }, (_, index) => ({
    id: count - index,
    title: "Announcement " + (count - index),
    subject: "Subject " + (count - index),
    bodyHtml: "Body",
    status: "draft",
    recipientCount: 0,
    sentAt: null,
    sendStartedAt: null,
    sendClaimToken: null,
    sendClaimUntil: null,
    recipientsInitialized: false,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  }));
}
function mount(element: ReactNode) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false },
    },
  });
  clients.push(client);
  const wrap = (child: ReactNode) =>
    createElement(QueryClientProvider, { client }, child);
  const view = render(wrap(element));
  return {
    ...view,
    rerenderChild: (child: ReactNode) => view.rerender(wrap(child)),
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  seed(0);
  deliveries = [];
  probe.list.mockImplementation(
    async ({ data }: { data: { offset: number; limit: number } }) => ({
      items: entries.slice(data.offset, data.offset + data.limit),
      total: entries.length,
    }),
  );
  probe.deliveries.mockImplementation(
    async ({ data }: { data: { offset: number; limit: number } }) => ({
      items: deliveries.slice(data.offset, data.offset + data.limit),
      total: deliveries.length,
      deliveryStats: {
        total: deliveries.length,
        pending: deliveries.length,
        sent: 0,
        failed: 0,
      },
    }),
  );
  probe.remove.mockImplementation(
    async ({ data }: { data: { id: number } }) => {
      entries = entries.filter((entry) => entry.id !== data.id);
      return { data: { success: true }, error: null };
    },
  );
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

describe.each([
  "default",
  "flare",
  "fuwari",
])("%s announcement pagination and deletion", (name) => {
  it.each([
    0, 50, 51,
  ])("makes %i announcements reachable without duplicate pages", async (count) => {
    probe.name = name;
    seed(count);
    mount(
      createElement(AnnouncementsTable, { onEdit: vi.fn(), onNew: vi.fn() }),
    );
    if (count === 0) {
      expect(
        await screen.findByText("announcements_list_empty"),
      ).not.toBeNull();
      expect(
        screen.queryByLabelText("pagination_next", { selector: "button" }),
      ).toBeNull();
      return;
    }
    expect(await screen.findByText("Announcement " + count)).not.toBeNull();
    if (count === 50) {
      expect(
        screen.queryByLabelText("pagination_next", { selector: "button" }),
      ).toBeNull();
      return;
    }
    fireEvent.click(
      screen.getByLabelText("pagination_next", { selector: "button" }),
    );
    expect(await screen.findByText("Announcement 1")).not.toBeNull();
    expect(screen.queryByText("Announcement 51")).toBeNull();
    expect(probe.list).toHaveBeenCalledWith({
      data: { offset: 50, limit: 50 },
    });
    fireEvent.click(
      screen.getByLabelText("pagination_prev", { selector: "button" }),
    );
    expect(await screen.findByText("Announcement 51")).not.toBeNull();
  });

  it("recovers the last page after its final announcement is deleted", async () => {
    probe.name = name;
    seed(51);
    mount(
      createElement(AnnouncementsTable, { onEdit: vi.fn(), onNew: vi.fn() }),
    );
    await screen.findByText("Announcement 51");
    fireEvent.click(
      screen.getByLabelText("pagination_next", { selector: "button" }),
    );
    await screen.findByText("Announcement 1");
    fireEvent.click(
      screen.getByRole("button", { name: "announcements_actions_delete" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "announcements_delete_confirm" }),
    );
    await waitFor(() => expect(probe.remove).toHaveBeenCalledOnce());
    expect(await screen.findByText("Announcement 51")).not.toBeNull();
    await waitFor(() =>
      expect(
        screen.queryByLabelText("pagination_next", { selector: "button" }),
      ).toBeNull(),
    );
  });

  it.each([
    "ANNOUNCEMENT_BUSY",
    "ANNOUNCEMENT_NOT_FOUND",
  ])("keeps confirmation and reports %s without success", async (reason) => {
    probe.name = name;
    seed(1);
    probe.remove.mockResolvedValue({ data: null, error: { reason } });
    mount(
      createElement(AnnouncementsTable, { onEdit: vi.fn(), onNew: vi.fn() }),
    );
    await screen.findByText("Announcement 1");
    fireEvent.click(
      screen.getByRole("button", { name: "announcements_actions_delete" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "announcements_delete_confirm" }),
    );
    await waitFor(() =>
      expect(probe.error).toHaveBeenCalledWith("announcements_delete_error"),
    );
    expect(probe.success).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeNull();
    expect(screen.getByText("Announcement 1")).not.toBeNull();
  });

  it("reaches delivery 101 and resets pagination when the announcement changes", async () => {
    probe.name = name;
    deliveries = Array.from({ length: 101 }, (_, index) => ({
      id: 101 - index,
      announcementId: 1,
      userId: "u" + (101 - index),
      userName: "Person " + (101 - index),
      email: "u" + (101 - index) + "@example.test",
      status: "pending",
      error: null,
      attempts: 0,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    }));
    const view = mount(
      createElement(AnnouncementDeliveriesModal, {
        isOpen: true,
        onClose: vi.fn(),
        announcementId: 1,
      }),
    );
    await screen.findByText("Person 101");
    fireEvent.click(
      screen.getByLabelText("pagination_next", { selector: "button" }),
    );
    expect(await screen.findByText("Person 1")).not.toBeNull();
    expect(screen.queryByText("Person 101")).toBeNull();
    expect(probe.deliveries).toHaveBeenCalledWith({
      data: { announcementId: 1, offset: 100, limit: 100, status: undefined },
    });
    view.rerenderChild(
      createElement(AnnouncementDeliveriesModal, {
        isOpen: true,
        onClose: vi.fn(),
        announcementId: 2,
      }),
    );
    expect(await screen.findByText("Person 101")).not.toBeNull();
    expect(probe.deliveries).toHaveBeenCalledWith({
      data: { announcementId: 2, offset: 0, limit: 100, status: undefined },
    });
  });
});
