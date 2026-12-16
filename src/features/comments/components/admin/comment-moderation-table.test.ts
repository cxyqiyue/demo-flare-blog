// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { m } from "@/paraglide/messages";
import { getLocale, overwriteGetLocale } from "@/paraglide/runtime";

const state = vi.hoisted(() => ({
  theme: "flare",
  status: "published",
  failed: false,
  refetch: vi.fn(),
  userHoverCard: vi.fn(),
}));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return state.theme === "flare";
  },
  get isFuwari() {
    return state.theme === "fuwari";
  },
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({}),
  useQuery: () => ({
    data: {
      items: state.failed
        ? []
        : [
            {
              id: 1,
              userId: "comment-author",
              user: { name: "Comment author", image: null },
              content: null,
              status: state.status,
              createdAt: "2026-12-01T00:00:00Z",
            },
          ],
      total: 1,
    },
    isLoading: false,
    isError: state.failed,
    refetch: state.refetch,
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  getRouteApi: () => ({ useNavigate: () => vi.fn() }),
  Link: () => null,
}));
vi.mock("../../hooks/use-comments", () => ({
  useAdminComments: () => ({ moderateAsync: vi.fn() }),
}));
vi.mock("../../queries", () => ({
  allCommentsQuery: vi.fn(),
  COMMENTS_KEYS: { all: ["comments"] },
}));
vi.mock("@/components/admin/admin-pagination", () => ({
  AdminPagination: () => null,
}));
vi.mock("@/components/ui/confirmation-modal", () => ({ default: () => null }));
vi.mock(
  "@/features/theme/themes/default/components/comments/view/expandable-content",
  () => ({ ExpandableContent: () => null }),
);
vi.mock("./comment-moderation-actions", () => ({
  CommentModerationActions: () => null,
}));
vi.mock("./user-hover-card", () => ({ UserHoverCard: state.userHoverCard }));

import { CommentModerationTable } from "./comment-moderation-table";

const originalGetLocale = getLocale;
afterEach(() => {
  cleanup();
  overwriteGetLocale(originalGetLocale);
  state.theme = "flare";
  state.failed = false;
  state.userHoverCard.mockReset();
});

describe("comment moderation theme presentation", () => {
  it.each([
    ["published", "Published", "bg-emerald-500/10"],
    ["pending", "Pending", "bg-amber-500/10"],
    ["verifying", "Verifying", "bg-blue-500/10"],
    ["blocked", "Blocked", "bg-red-500/10"],
    ["deleted", "Deleted", "bg-muted"],
  ])("renders the Flare %s status as a readable semantic pill", (status, label, color) => {
    overwriteGetLocale(() => "en");
    state.status = status;
    render(createElement(CommentModerationTable));

    const badge = screen.getByText(label, { exact: true });
    expect(badge.tagName).toBe("SPAN");
    expect(badge.className).toContain("rounded-full");
    expect(badge.className).toContain("text-xs");
    expect(badge.className).toContain(color);
    expect(badge.className).not.toMatch(/font-mono|uppercase|tracking-widest/);
    expect(screen.queryByText(`[${label}]`, { exact: true })).toBeNull();
    expect(state.userHoverCard).toHaveBeenCalled();
  });

  it("offers retry for a failed refresh of an empty cache", () => {
    state.failed = true;
    render(createElement(CommentModerationTable));
    expect(screen.queryByText(m.comments_empty())).toBeNull();
    screen.getByRole("button", { name: m.error_retry() }).click();
    expect(state.refetch).toHaveBeenCalledOnce();
  });
  it("uses the translated Flare status label", () => {
    overwriteGetLocale(() => "zh");
    state.status = "pending";
    render(createElement(CommentModerationTable));
    expect(screen.getByText("待审核", { exact: true }).className).toContain(
      "rounded-full",
    );
  });

  it("preserves the default theme's bracketed status", () => {
    overwriteGetLocale(() => "en");
    state.theme = "default";
    state.status = "pending";
    render(createElement(CommentModerationTable));
    for (const badge of screen.getAllByText("[Pending]", { exact: true })) {
      expect(badge.className).toContain("font-mono");
      expect(badge.className).toContain("text-[9px]");
    }
  });

  it.each([
    "default",
    "flare",
    "fuwari",
  ])("renders the %s desktop user hover-card trigger as a named focusable button without nested controls", (theme) => {
    overwriteGetLocale(() => "en");
    state.theme = theme;
    state.userHoverCard.mockImplementation(
      ({ children }: { children: ReactNode }) => children,
    );
    render(createElement(CommentModerationTable));

    for (const checkbox of screen.getAllByRole("checkbox")) {
      expect(checkbox.getAttribute("aria-label")?.trim()).toBeTruthy();
    }
    expect(state.userHoverCard).toHaveBeenCalled();
    const trigger = screen.getByRole("button", {
      name: "Comment author",
    });
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger.getAttribute("type")).toBe("button");
    if (theme !== "flare") expect(trigger.closest(".md\\:grid")).not.toBeNull();
    expect(trigger.textContent).toContain("Comment author");
    expect(trigger.className).toContain("focus-visible:ring-2");
    expect(trigger.className).toContain("focus-visible:ring-ring");
    expect(trigger.querySelector("div")).toBeNull();
    expect(
      trigger.querySelector(
        'a, button, input, select, textarea, [contenteditable="true"], [role="button"], [role="link"], [tabindex]',
      ),
    ).toBeNull();

    trigger.focus();
    expect(document.activeElement).toBe(trigger);
  });

  it("preserves the Fuwari status treatment", () => {
    overwriteGetLocale(() => "en");
    state.theme = "fuwari";
    state.status = "pending";
    render(createElement(CommentModerationTable));
    for (const badge of screen.getAllByText("Pending", { exact: true })) {
      expect(badge.className).toContain("rounded-lg");
      expect(badge.className).toContain("text-[11px]");
    }
  });
});
