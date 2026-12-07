// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
  useSearch: () => ({}),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/lib/shiki", () => ({ highlight: vi.fn(async () => "") }));
// ConfirmationModal imports this build-time selector; modal styling is outside
// these real Post/Comment/Moment image caller tests.
vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock(
  "@/features/theme/themes/default/components/comments/view/comment-section",
  () => ({ CommentSection: () => null }),
);
vi.mock(
  "@/features/theme/themes/flare/components/comments/view/comment-section",
  () => ({ CommentSection: () => null }),
);
vi.mock(
  "@/features/theme/themes/fuwari/components/comments/view/comment-section",
  () => ({ CommentSection: () => null }),
);

import { MarkdownContent } from "@/features/about/components/markdown-content";
import type { MomentWithStats } from "@/features/moments/moments.schema";
import { renderCommentReact as defaultComment } from "./default/components/comments/view/comment-render";
import { renderReact as defaultPost } from "./default/components/content/render";
import DefaultImage from "./default/components/content/zoomable-image";
import { MomentCard as DefaultMoment } from "./default/pages/moments/moment-card";
import { renderCommentReact as flareComment } from "./flare/components/comments/view/comment-render";
import { MomentCard as FlareMoment } from "./flare/pages/moments/moment-card";
import { renderCommentReact as fuwariComment } from "./fuwari/components/comments/view/comment-render";
import { renderReact as fuwariPost } from "./fuwari/components/content/render";
import FuwariImage from "./fuwari/components/content/zoomable-image";
import { MomentCard as FuwariMoment } from "./fuwari/pages/moments/moment-card";

const imageDoc = {
  type: "doc",
  content: [
    {
      type: "image",
      attrs: { src: "/lake.jpg", alt: "Lake", width: 900, height: 600 },
    },
  ],
};
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.body.style.overflow = "";
});

function expectFocusCycle(dialog: HTMLElement) {
  const close = within(dialog).getByRole("button", { name: "common_close" });
  expect(document.activeElement).toBe(close);
  close.focus();
  expect(fireEvent.keyDown(close, { key: "Tab" })).toBe(false);
  expect(document.activeElement).toBe(close);
  expect(fireEvent.keyDown(close, { key: "Tab", shiftKey: true })).toBe(false);
  expect(document.activeElement).toBe(close);
}

describe.each([
  { name: "Default", Component: DefaultImage, post: defaultPost },
  { name: "Fuwari", Component: FuwariImage, post: fuwariPost },
])("$name Post image", ({ Component, post }) => {
  it("uses the actual Post renderer mapping and a named native keyboard button", () => {
    render(post(imageDoc));
    const trigger = screen.getByRole("button", {
      name: "common_view_full_image: Lake",
    });
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger.tabIndex).toBe(0);
    expect(trigger.getAttribute("type")).toBe("button");
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    // jsdom has no native keyboard default actions. detail=0 is the click a
    // browser dispatches for Enter/Space activation of this real button.
    for (const key of ["Enter", " "]) {
      trigger.focus();
      fireEvent.keyDown(trigger, { key });
      fireEvent.click(trigger, { detail: 0 });
      fireEvent.keyUp(trigger, { key });
      const dialog = screen.getByRole("dialog", { name: "Lake" });
      expectFocusCycle(dialog);
      fireEvent.keyDown(dialog, { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(trigger);
      act(() => vi.advanceTimersByTime(600));
      expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
      expect(
        screen.queryByRole("button", { name: "common_close", hidden: true }),
      ).toBeNull();
    }
  });

  it("restores pre-existing scroll/inert state, handles click-open without prior focus, and cleans up on unmount", () => {
    const background = document.createElement("button");
    document.body.appendChild(background);
    const preserved = document.createElement("div");
    preserved.inert = true;
    document.body.appendChild(preserved);
    document.body.style.overflow = "scroll";
    background.focus();
    const view = render(
      createElement(Component, { src: "/lake.jpg", alt: "Lake" }),
    );
    const trigger = screen.getByRole("button", {
      name: "common_view_full_image: Lake",
    });
    fireEvent.click(trigger);
    expect(background.inert).toBe(true);
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "common_close",
      }),
    );
    expect(document.activeElement).toBe(trigger);
    expect(background.inert).toBe(false);
    expect(preserved.inert).toBe(true);
    expect(document.body.style.overflow).toBe("scroll");
    fireEvent.click(trigger);
    view.unmount();
    expect(background.inert).toBe(false);
    expect(preserved.inert).toBe(true);
    expect(document.body.style.overflow).toBe("scroll");
    expect(fireEvent.keyDown(background, { key: "Escape" })).toBe(true);
  });

  it("does not mount controls or lock scrolling for a missing source", () => {
    document.body.style.overflow = "clip";
    render(createElement(Component, { alt: "Missing" }));
    expect(screen.queryByRole("button", { hidden: true })).toBeNull();
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(document.body.style.overflow).toBe("clip");
  });
});

const comments = [
  { name: "Default", render: defaultComment },
  { name: "Flare", render: flareComment },
  { name: "Fuwari", render: fuwariComment },
];
describe.each(comments)("$name real Comment image caller", ({
  render: renderComment,
}) => {
  it("enters the shared dialog, traps focus and restores the actual image trigger", () => {
    render(renderComment(imageDoc, { zoomableImages: true }));
    const trigger = screen.getByRole("button", {
      name: "common_view_full_image",
    });
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Lake" });
    expectFocusCycle(dialog);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

const moment: MomentWithStats = {
  id: 1,
  content: null,
  images: ["/moment.jpg"],
  videoUrl: null,
  authorUserId: null,
  author: null,
  createdAt: new Date("2026-12-01"),
  updatedAt: new Date("2026-12-01"),
  likeCount: 2,
  commentCount: 0,
  isLiked: false,
};
describe.each([
  { name: "Default", Component: DefaultMoment },
  { name: "Flare", Component: FlareMoment },
  { name: "Fuwari", Component: FuwariMoment },
])("$name real Moment image caller", ({ Component }) => {
  it("restores the clicked grid thumbnail and leaves the card usable", () => {
    render(
      createElement(Component, {
        moment,
        isAdmin: false,
        isSuperAdmin: false,
        onToggleLike: vi.fn(async () => true),
        onDelete: vi.fn(async () => ({ deleted: true as const })),
        onUpdate: vi.fn(async () => ({
          saved: true as const,
          saveToken: "saved-token",
        })),
      }),
    );
    const trigger = screen.getByRole("button", {
      name: "common_view_full_image",
    });
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "common_image_preview" });
    expectFocusCycle(dialog);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "common_close" }),
    );
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.inert).not.toBe(true);
  });
});

describe("real About Markdown image caller", () => {
  it.each([
    "Enter",
    " ",
    "pointer",
  ])("restores the exact second image for %s activation", (key) => {
    render(
      createElement(MarkdownContent, {
        markdown: "",
        preRenderedHtml:
          '<p><img src="/first.jpg" alt="First"><img src="/second.jpg" alt="Second"></p>',
      }),
    );
    const trigger = screen.getAllByRole("button", {
      name: "common_view_full_image",
    })[1];
    if (key === "pointer") fireEvent.click(trigger);
    else {
      trigger.focus();
      fireEvent.keyDown(trigger, { key });
    }
    const dialog = screen.getByRole("dialog", { name: "Second" });
    expect(trigger.isConnected).toBe(true);
    expectFocusCycle(dialog);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(document.activeElement).toBe(trigger);
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  });
});
