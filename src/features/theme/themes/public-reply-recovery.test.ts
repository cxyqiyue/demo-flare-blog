// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CommentWithUser,
  RootCommentWithReplyCount,
} from "@/features/comments/comments.schema";

const probe = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/features/comments/api/comments.admin.api", () => ({
  getAllCommentsFn: vi.fn(),
}));
vi.mock("@/features/comments/api/comments.public.api", () => ({
  getRepliesByRootIdFn: probe.load,
  getRootCommentsByTargetFn: vi.fn(),
  getMyCommentsFn: vi.fn(),
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@/lib/auth/auth.client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "reader" } } }) },
}));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
  Link: ({ children }: { children: ReactNode }) =>
    createElement("a", { href: "/login" }, children),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy(
    {},
    {
      get: (_, key) => (args?: { name?: string }) =>
        args?.name ? `${String(key)} ${args.name}` : String(key),
    },
  ),
}));
vi.mock("./default/components/comments/view/expandable-content", () => ({
  ExpandableContent: () => null,
}));
vi.mock("./flare/components/comments/view/expandable-content", () => ({
  ExpandableContent: () => null,
}));
vi.mock("./fuwari/components/comments/view/expandable-content", () => ({
  ExpandableContent: () => null,
}));
vi.mock("./default/components/comments/view/comment-reply-form", () => ({
  CommentReplyForm: () => null,
}));
vi.mock("./flare/components/comments/view/comment-reply-form", () => ({
  CommentReplyForm: () => null,
}));
vi.mock("./fuwari/components/comments/editor/comment-editor", () => ({
  FuwariCommentEditor: () => null,
}));

import { CommentList as DefaultList } from "./default/components/comments/view/comment-list";
import { CommentList as FlareList } from "./flare/components/comments/view/comment-list";
import { FuwariCommentList as FuwariList } from "./fuwari/components/comments/view/comment-list";

function comment(id: number, name: string): CommentWithUser {
  return {
    id,
    content: null,
    rootId: null,
    replyToCommentId: null,
    status: "published",
    aiReason: null,
    postId: 7,
    momentId: null,
    aboutArticleId: null,
    userId: name,
    createdAt: new Date("2026-12-01"),
    updatedAt: new Date("2026-12-01"),
    user: { id: name, name, image: null, role: "user" },
  };
}
const root: RootCommentWithReplyCount = {
  ...comment(1, "Root author"),
  replyCount: 2,
};
const firstReply = {
  ...comment(2, "Reply author"),
  rootId: 1,
  replyTo: { id: "old-target", name: "Historical target" },
};
const secondReply = {
  ...comment(3, "Second author"),
  rootId: 1,
  replyTo: null,
};
const clients: QueryClient[] = [];
function mount(List: typeof DefaultList, onReply = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  clients.push(client);
  return render(
    createElement(
      QueryClientProvider,
      { client },
      createElement(List, {
        rootComments: [root],
        target: { postId: 7 },
        initialExpandedRootId: 1,
        onReply,
      }),
    ),
  );
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
beforeEach(() => {
  probe.load.mockReset();
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

describe.each([
  ["Default", DefaultList],
  ["Flare", FlareList],
  ["Fuwari", FuwariList],
] as const)("%s real reply list", (_theme, List) => {
  it("recovers an initial failure and makes retry unavailable while reloading", async () => {
    const pending = deferred<{ items: (typeof firstReply)[]; total: number }>();
    probe.load
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(pending.promise);
    mount(List);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "comments_load_failed",
    );
    const retry = screen.getByRole("button", { name: "error_retry" });
    fireEvent.click(retry);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "error_retry" })).toBeNull(),
    );
    fireEvent.click(retry);
    expect(probe.load).toHaveBeenCalledTimes(2);
    await act(async () => {
      pending.resolve({ items: [firstReply], total: 1 });
    });
    expect(await screen.findByText("Reply author")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retains the first page and retries the failed offset without duplicating replies", async () => {
    probe.load
      .mockResolvedValueOnce({ items: [firstReply], total: 2 })
      .mockRejectedValueOnce(new Error("second page offline"))
      .mockResolvedValueOnce({ items: [secondReply], total: 2 });
    const view = mount(List);
    await screen.findByText("Reply author");
    fireEvent.click(
      screen.getByRole("button", { name: "comments_list_load_more_replies" }),
    );
    await screen.findByRole("alert");
    expect(screen.getByText("Reply author")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "error_retry" }));
    await screen.findByText("Second author");
    expect(view.container.querySelectorAll("#comment-2")).toHaveLength(1);
    expect(view.container.querySelectorAll("#comment-3")).toHaveLength(1);
    expect(
      probe.load.mock.calls.map(([request]) => request.data.offset),
    ).toEqual([0, 1, 1]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the historical reply label but targets the clicked reply's author", async () => {
    probe.load.mockResolvedValue({ items: [firstReply], total: 1 });
    const onReply = vi.fn();
    const view = mount(List, onReply);
    await screen.findByText("Reply author");
    expect(
      screen.getByText("comments_item_reply_to Historical target"),
    ).toBeTruthy();
    const reply = view.container.querySelector<HTMLElement>("#comment-2");
    if (!reply) throw new Error("Reply missing");
    fireEvent.click(
      within(reply).getByRole("button", { name: "comments_item_reply" }),
    );
    expect(onReply).toHaveBeenCalledWith(1, 2, "Reply author");
  });
});
