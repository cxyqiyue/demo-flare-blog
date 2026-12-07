// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MomentWithStats } from "@/features/moments/moments.schema";

const probe = vi.hoisted(() => ({
  search: {} as {
    momentId?: number;
    highlightCommentId?: number;
    rootId?: number;
  },
}));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
  useSearch: () => probe.search,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@/components/ui/confirmation-modal", () => ({ default: () => null }));
vi.mock("@/features/moments/components/moment-editor-config", () => ({
  collectImageUrls: () => [],
}));
vi.mock(
  "@/features/theme/themes/default/components/comments/view/comment-render",
  () => ({ renderCommentReact: () => null }),
);
vi.mock(
  "@/features/theme/themes/flare/components/comments/view/comment-render",
  () => ({ renderCommentReact: () => null }),
);
vi.mock(
  "@/features/theme/themes/fuwari/components/comments/view/comment-render",
  () => ({ renderCommentReact: () => null }),
);
vi.mock(
  "@/features/theme/themes/default/components/comments/view/comment-section",
  () => ({
    CommentSection: ({ momentId }: { momentId: number }) =>
      createElement("section", { "aria-label": `comments-${momentId}` }),
  }),
);
vi.mock(
  "@/features/theme/themes/flare/components/comments/view/comment-section",
  () => ({
    CommentSection: ({ momentId }: { momentId: number }) =>
      createElement("section", { "aria-label": `comments-${momentId}` }),
  }),
);
vi.mock(
  "@/features/theme/themes/fuwari/components/comments/view/comment-section",
  () => ({
    FuwariCommentSection: ({ momentId }: { momentId: number }) =>
      createElement("section", { "aria-label": `comments-${momentId}` }),
  }),
);

import { MomentCard as DefaultCard } from "./default/pages/moments/moment-card";
import { MomentCard as FlareCard } from "./flare/pages/moments/moment-card";
import { MomentCard as FuwariCard } from "./fuwari/pages/moments/moment-card";

const moment: MomentWithStats = {
  id: 7,
  content: null,
  images: [],
  videoUrl: null,
  authorUserId: null,
  author: null,
  createdAt: new Date("2026-12-01"),
  updatedAt: new Date("2026-12-01"),
  likeCount: 0,
  commentCount: 2,
  isLiked: false,
};
const props = {
  moment,
  isAdmin: false,
  isSuperAdmin: false,
  onToggleLike: vi.fn(async () => true),
  onDelete: vi.fn(async () => ({ deleted: true as const })),
  onUpdate: vi.fn(async () => ({
    saved: true as const,
    saveToken: "saved-token",
  })),
};
beforeEach(() => {
  probe.search = {};
});
afterEach(cleanup);

describe.each([
  ["Default", DefaultCard],
  ["Flare", FlareCard],
  ["Fuwari", FuwariCard],
] as const)("%s real MomentCard notification navigation", (_theme, Component) => {
  it("opens only the matching card for a comment deep link", () => {
    probe.search = { momentId: 7, highlightCommentId: 20, rootId: 10 };
    render(
      createElement(
        "div",
        null,
        createElement(Component, props),
        createElement(Component, { ...props, moment: { ...moment, id: 8 } }),
      ),
    );
    expect(screen.getByRole("region", { name: "comments-7" })).toBeDefined();
    expect(screen.queryByRole("region", { name: "comments-8" })).toBeNull();
  });

  it.each([
    { momentId: 7 },
    { highlightCommentId: 20 },
    { momentId: 8, highlightCommentId: 20, rootId: 10 },
  ])("keeps comments closed for incomplete or non-target search: %j", (search) => {
    probe.search = search;
    render(createElement(Component, props));
    expect(screen.queryByRole("region", { name: "comments-7" })).toBeNull();
  });

  it("reacts to later search changes and can reopen a manually closed target", () => {
    const view = render(createElement(Component, props));
    expect(screen.queryByRole("region", { name: "comments-7" })).toBeNull();
    probe.search = { momentId: 7, highlightCommentId: 20, rootId: 10 };
    view.rerender(createElement(Component, props));
    expect(screen.getByRole("region", { name: "comments-7" })).toBeDefined();
    const toggle = view.container
      .querySelector("svg.lucide-message-circle")
      ?.closest("button");
    if (!toggle) throw new Error("Comment toggle missing");
    fireEvent.click(toggle);
    expect(screen.queryByRole("region", { name: "comments-7" })).toBeNull();
    probe.search = { momentId: 7, highlightCommentId: 21, rootId: 10 };
    view.rerender(createElement(Component, props));
    expect(screen.getByRole("region", { name: "comments-7" })).toBeDefined();
  });
});
