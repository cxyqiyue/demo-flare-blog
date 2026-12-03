// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  theme: "flare",
  query: {
    data: { items: [] as unknown[], total: 1 },
    isLoading: false,
    isError: false,
  },
  update: vi.fn(),
}));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return state.theme === "flare";
  },
  get isFuwari() {
    return state.theme === "fuwari";
  },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => state.query,
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@tanstack/react-router", () => ({
  getRouteApi: () => ({ useNavigate: () => vi.fn() }),
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/admin/admin-pagination", () => ({
  AdminPagination: () => null,
}));
vi.mock("../../queries", () => ({
  allFriendLinksQuery: () => ({}),
  FRIEND_LINKS_KEYS: { all: [] },
}));
vi.mock("../../hooks/use-friend-links", () => ({
  useAdminFriendLinks: () => ({ update: state.update, isUpdating: false }),
}));

import { FriendLinkModerationTable } from "./friend-link-moderation-table";

const row = (siteName: string) => ({
  id: 1,
  siteName,
  siteUrl: "https://example.com",
  status: "approved",
  createdAt: new Date(),
  updatedAt: new Date(),
  description: "",
  logoUrl: "",
  contactEmail: "",
  user: null,
});
function openEdit() {
  if (state.theme !== "flare") {
    fireEvent.click(screen.getAllByTitle("friend_links_action_btn")[0]);
  }
  fireEvent.click(
    screen.getByText("friend_links_action_edit").closest("button")!,
  );
}
afterEach(cleanup);
beforeEach(() => {
  state.query.data = { items: [row("A")], total: 1 };
  state.update
    .mockReset()
    .mockImplementation((_input, options) => options.onSuccess());
});
describe.each([
  "flare",
  "fuwari",
  "default",
])("friend edit sessions (%s)", (theme) => {
  beforeEach(() => {
    state.theme = theme;
  });
  it("starts every reopened form from latest saved row after save/refetch/cancel", async () => {
    const view = render(createElement(FriendLinkModerationTable));
    openEdit();
    fireEvent.change(screen.getByDisplayValue("A"), { target: { value: "B" } });
    fireEvent.click(
      screen.getByText("friend_links_edit_modal_save").closest("button")!,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(state.update).toHaveBeenCalledWith(
      { data: expect.objectContaining({ id: 1, siteName: "B" }) },
      expect.any(Object),
    );
    state.query.data = { items: [row("B")], total: 1 };
    view.rerender(createElement(FriendLinkModerationTable));
    openEdit();
    expect(screen.getByDisplayValue("B")).toBeTruthy();
    fireEvent.click(
      screen.getByText("friend_links_batch_cancel").closest("button")!,
    );
    openEdit();
    expect(screen.getByDisplayValue("B")).toBeTruthy();
    expect(screen.queryByDisplayValue("A")).toBeNull();
  });
  it("preserves an active dirty draft through refetch but resets after cancel", () => {
    const view = render(createElement(FriendLinkModerationTable));
    openEdit();
    fireEvent.change(screen.getByDisplayValue("A"), {
      target: { value: "Draft" },
    });
    state.query.data = { items: [row("Server B")], total: 1 };
    view.rerender(createElement(FriendLinkModerationTable));
    expect(screen.getByDisplayValue("Draft")).toBeTruthy();
    fireEvent.click(
      screen.getByText("friend_links_batch_cancel").closest("button")!,
    );
    openEdit();
    expect(screen.getByDisplayValue("Server B")).toBeTruthy();
  });
});
