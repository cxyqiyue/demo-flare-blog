// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { type ComponentType, createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  theme: { isFlare: false, isFuwari: false },
  response: { items: [] as unknown[], total: 0 },
  navigate: vi.fn(),
  invalidate: vi.fn(),
  action: vi.fn(),
  loading: vi.fn(() => "batch-toast"),
  error: vi.fn(),
  success: vi.fn(),
}));
vi.mock("@/lib/theme-mode", () => state.theme);
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: state.response, isLoading: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: state.invalidate }),
}));
vi.mock("@tanstack/react-router", () => ({
  getRouteApi: () => ({ useNavigate: () => state.navigate }),
  Link: ({ children }: { children: ReactNode }) =>
    createElement("a", null, children),
}));
vi.mock("sonner", () => ({
  toast: { loading: state.loading, error: state.error, success: state.success },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy(
    {},
    {
      get: (_target, key) => () => String(key),
    },
  ),
}));
vi.mock("@/features/comments/queries", () => ({
  allCommentsQuery: () => ({}),
  COMMENTS_KEYS: { all: ["comments"] },
}));
vi.mock("@/features/friend-links/queries", () => ({
  allFriendLinksQuery: () => ({}),
  FRIEND_LINKS_KEYS: { all: ["friend-links"] },
}));
vi.mock("@/features/comments/hooks/use-comments", () => ({
  useAdminComments: () => ({ moderateAsync: state.action }),
}));
vi.mock("@/features/friend-links/hooks/use-friend-links", () => ({
  useAdminFriendLinks: () => ({
    approveAsync: state.action,
    rejectAsync: state.action,
  }),
}));
vi.mock("@/features/friend-links/friend-links.schema", () => ({
  createCreateFriendLinkSchema: () => ({}),
}));
vi.mock(
  "@/features/comments/components/admin/comment-moderation-actions",
  () => ({
    CommentModerationActions: ({ disabled }: { disabled: boolean }) =>
      createElement("button", { disabled }, "Row action"),
  }),
);
vi.mock("@/features/comments/components/admin/user-hover-card", () => ({
  UserHoverCard: ({ children }: { children: ReactNode }) => children,
}));
vi.mock(
  "@/features/theme/themes/default/components/comments/view/expandable-content",
  () => ({
    ExpandableContent: () => null,
  }),
);
vi.mock("@/components/ui/confirmation-modal", () => ({
  default: ({
    isOpen,
    onConfirm,
    isLoading,
  }: {
    isOpen: boolean;
    onConfirm: () => void;
    isLoading: boolean;
  }) =>
    isOpen
      ? createElement(
          "button",
          { onClick: onConfirm, disabled: isLoading },
          "Confirm batch",
        )
      : null,
}));

import { CommentModerationTable } from "@/features/comments/components/admin/comment-moderation-table";
import { FriendLinkModerationTable } from "@/features/friend-links/components/admin/friend-link-moderation-table";

beforeEach(() => {
  vi.clearAllMocks();
  state.response = { items: [], total: 0 };
});
afterEach(cleanup);

const tables: readonly {
  name: string;
  Component: ComponentType<{ page?: number }>;
  prefix: string;
}[] = [
  { name: "comments", Component: CommentModerationTable, prefix: "comments" },
  {
    name: "friend links",
    Component: FriendLinkModerationTable,
    prefix: "friend_links",
  },
] as const;

describe.each(tables)("$name moderation table", ({ Component, prefix }) => {
  it.each([
    "default",
    "fuwari",
    "flare",
  ] as const)("retains empty-page navigation in %s", (theme) => {
    state.theme.isFlare = theme === "flare";
    state.theme.isFuwari = theme === "fuwari";
    render(createElement(Component, { page: 3 }));
    expect(screen.getByText(`${prefix}_empty`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "pagination_prev" }));
    const options = state.navigate.mock.calls[0][0] as {
      search: (prev: Record<string, unknown>) => Record<string, unknown>;
    };
    expect(options.search({ status: "pending" })).toEqual({
      status: "pending",
      page: 1,
    });
  });

  it("reports business failures once, retains failed selection, and locks row actions", async () => {
    state.theme.isFlare = true;
    state.theme.isFuwari = false;
    state.response = {
      items: [1, 2].map((id) => ({
        id,
        status: "pending",
        content: null,
        createdAt: new Date(),
        siteName: `Site ${id}`,
        siteUrl: "https://example.com",
        user: { name: `User ${id}` },
      })),
      total: 2,
    };
    let resolve!: (result: { error?: string }) => void;
    const request = new Promise<{ error?: string }>((yes) => {
      resolve = yes;
    });
    state.action.mockImplementation(({ data }: { data: { id: number } }) =>
      data.id === 1 ? Promise.resolve({}) : request,
    );
    render(createElement(Component, { page: 1 }));
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    const approve = screen.getByRole("button", {
      name: `${prefix}_batch_approve`,
    });
    fireEvent.click(approve);
    if (prefix === "comments") {
      expect(state.action).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Confirm batch" }));
    }
    expect(approve.hasAttribute("disabled")).toBe(true);
    for (const checkbox of screen.getAllByRole("checkbox"))
      expect(checkbox.hasAttribute("disabled")).toBe(true);
    for (const action of screen.queryAllByRole("button", {
      name: "Row action",
    }))
      expect(action.hasAttribute("disabled")).toBe(true);
    fireEvent.click(approve);
    await act(async () => {
      resolve({ error: "not found" });
      await request;
    });
    expect(state.action).toHaveBeenCalledTimes(2);
    expect(state.error).toHaveBeenCalledOnce();
    expect(state.success).not.toHaveBeenCalled();
    expect(state.invalidate).toHaveBeenCalledOnce();
    const checkboxes = screen.getAllByRole<HTMLInputElement>("checkbox");
    expect(checkboxes[1].checked).toBe(false);
    expect(checkboxes[2].checked).toBe(true);
  });
});
