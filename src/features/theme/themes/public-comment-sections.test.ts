// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { JSONContent } from "@tiptap/react";
import { createElement, type ReactNode, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { submitUnchangedDraft } from "@/lib/editor/submit-draft";

const probe = vi.hoisted(() => ({
  load: vi.fn(),
  create: vi.fn(),
  session: { user: { id: "reader" } } as { user: { id: string } } | null,
  submitResult: undefined as boolean | undefined,
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@/features/comments/queries", () => ({
  rootCommentsByTargetInfiniteQuery: (target: object, userId?: string) => ({
    queryKey: ["roots", target, userId],
    queryFn: probe.load,
    initialPageParam: 0,
    getNextPageParam: () => undefined,
  }),
}));
vi.mock("@/features/comments/hooks/use-comments", () => ({
  useComments: () => ({
    createComment: probe.create,
    deleteComment: vi.fn(),
    isCreating: false,
    isDeleting: false,
  }),
}));
vi.mock("@/lib/auth/auth.client", () => ({
  authClient: { useSession: () => ({ data: probe.session }) },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) =>
    createElement("a", { href: "/login" }, children),
  useRouterState: ({ select }: { select: (state: object) => unknown }) =>
    select({ location: { search: {}, href: "/post/one" } }),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/components/ui/confirmation-modal", () => ({ default: () => null }));
vi.mock("./fuwari/components/comments/view/confirmation-modal", () => ({
  default: () => null,
}));
vi.mock("./default/components/comments/view/comment-editor", () => ({
  CommentEditor: () => null,
}));
vi.mock("./flare/components/comments/view/comment-editor", () => ({
  CommentEditor: () => null,
}));
vi.mock("./fuwari/components/comments/editor/comment-editor", () => ({
  FuwariCommentEditor: () => null,
}));
vi.mock("./default/components/comments/view/comment-list", () => ({
  CommentList: (props: ReplyListProps) => createElement(ReplyList, props),
}));
vi.mock("./flare/components/comments/view/comment-list", () => ({
  CommentList: (props: ReplyListProps) => createElement(ReplyList, props),
}));
vi.mock("./fuwari/components/comments/view/comment-list", () => ({
  FuwariCommentList: (props: ReplyListProps) => createElement(ReplyList, props),
}));

import { CommentSection as DefaultComments } from "./default/components/comments/view/comment-section";
import { CommentSection as FlareComments } from "./flare/components/comments/view/comment-section";
import { FuwariCommentSection as FuwariComments } from "./fuwari/components/comments/view/comment-section";

interface ReplyListProps {
  rootComments: { id: number }[];
  replyTarget: { rootId: number; commentId: number; sessionId: number } | null;
  onReply: (rootId: number, commentId: number, userName: string) => void;
  onCancelReply: () => void;
  onSubmitReply: (content: JSONContent) => Promise<boolean>;
}
function documentFor(text: string): JSONContent {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}
// Keep the actual editor draft-comparison helper, while replacing Tiptap's DOM.
function ReplyList(props: ReplyListProps) {
  const [text, setText] = useState("");
  const currentText = useRef(text);
  currentText.current = text;
  return createElement(
    "div",
    null,
    createElement("p", null, "Loaded comments: " + props.rootComments.length),
    createElement(
      "button",
      { onClick: () => props.onReply(1, 1, "one") },
      "Reply one",
    ),
    createElement(
      "button",
      { onClick: () => props.onReply(1, 2, "two") },
      "Reply two",
    ),
    props.replyTarget
      ? createElement(
          "div",
          null,
          createElement(
            "output",
            { "data-testid": "reply-target" },
            props.replyTarget.commentId,
          ),
          createElement("textarea", {
            "aria-label": "Reply draft",
            value: text,
            onChange: (e: { target: { value: string } }) =>
              setText(e.target.value),
          }),
          createElement(
            "button",
            {
              onClick: () => {
                void submitUnchangedDraft(
                  documentFor(text),
                  props.onSubmitReply,
                  () => documentFor(currentText.current),
                  () => setText(""),
                ).then((result) => {
                  probe.submitResult = result;
                });
              },
            },
            "Submit reply",
          ),
          createElement(
            "button",
            { onClick: props.onCancelReply },
            "Cancel reply",
          ),
        )
      : null,
  );
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
const clients: QueryClient[] = [];
function mount(Section: typeof DefaultComments) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  clients.push(client);
  return render(
    createElement(
      QueryClientProvider,
      { client },
      createElement(Section, { postId: 7 }),
    ),
  );
}
function startReply() {
  fireEvent.click(screen.getByRole("button", { name: "Reply one" }));
  fireEvent.change(screen.getByLabelText("Reply draft"), {
    target: { value: "submitted text" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Submit reply" }));
}
beforeEach(() => {
  probe.session = { user: { id: "reader" } };
  probe.load.mockReset().mockResolvedValue({ items: [{ id: 1 }], total: 1 });
  probe.create.mockReset().mockResolvedValue({});
  probe.submitResult = undefined;
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", window.location.pathname);
});

describe.each([
  ["Default", DefaultComments],
  ["Flare", FlareComments],
  ["Fuwari", FuwariComments],
] as const)("%s public Comment section", (_name, Section) => {
  it("can refetch an initial query failure instead of staying in a skeleton", async () => {
    probe.load.mockRejectedValueOnce(new Error("offline"));
    mount(Section);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "comments_load_failed",
    );
    expect(screen.queryByText(/Loaded comments/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "error_retry" }));
    expect(await screen.findByText("Loaded comments: 1")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(probe.load).toHaveBeenCalledTimes(2);
  });

  it("keeps newer text for the same reply target after an older submit succeeds", async () => {
    const pending = deferred<object>();
    probe.create.mockReturnValue(pending.promise);
    mount(Section);
    await screen.findByText("Loaded comments: 1");
    startReply();
    fireEvent.change(screen.getByLabelText("Reply draft"), {
      target: { value: "newer text" },
    });
    await act(async () => {
      pending.resolve({});
    });
    expect(
      (screen.getByLabelText("Reply draft") as HTMLTextAreaElement).value,
    ).toBe("newer text");
    expect(screen.getByTestId("reply-target").textContent).toBe("1");
    expect(probe.submitResult).toBe(true);
  });

  it.each([
    "switch",
    "cancel and reopen",
  ] as const)("protects a newer reply session after %s", async (mode) => {
    const pending = deferred<object>();
    probe.create.mockReturnValue(pending.promise);
    mount(Section);
    await screen.findByText("Loaded comments: 1");
    startReply();
    if (mode === "switch")
      fireEvent.click(screen.getByRole("button", { name: "Reply two" }));
    else {
      fireEvent.click(screen.getByRole("button", { name: "Cancel reply" }));
      fireEvent.click(screen.getByRole("button", { name: "Reply one" }));
    }
    // Use even the same text: session identity, not just draft comparison, must protect it.
    fireEvent.change(screen.getByLabelText("Reply draft"), {
      target: { value: "submitted text" },
    });
    await act(async () => {
      pending.resolve({});
    });
    expect(
      (screen.getByLabelText("Reply draft") as HTMLTextAreaElement).value,
    ).toBe("submitted text");
    expect(screen.getByTestId("reply-target").textContent).toBe(
      mode === "switch" ? "2" : "1",
    );
    expect(probe.submitResult).toBe(false);
    expect(probe.create.mock.calls[0][0].data).toMatchObject({
      postId: 7,
      rootId: 1,
      replyToCommentId: 1,
    });
  });

  it("lets the editor clear an unchanged successful reply without unmounting it", async () => {
    mount(Section);
    await screen.findByText("Loaded comments: 1");
    startReply();
    await act(async () => {});
    expect(
      (screen.getByLabelText("Reply draft") as HTMLTextAreaElement).value,
    ).toBe("");
    expect(screen.getByTestId("reply-target").textContent).toBe("1");
    expect(probe.submitResult).toBe(true);
  });

  it("preserves a rejected reply for retry", async () => {
    probe.create.mockResolvedValue({ error: "not saved" });
    mount(Section);
    await screen.findByText("Loaded comments: 1");
    startReply();
    await act(async () => {});
    expect(
      (screen.getByLabelText("Reply draft") as HTMLTextAreaElement).value,
    ).toBe("submitted text");
    expect(probe.submitResult).toBe(false);
  });

  it.each([
    true,
    false,
  ])("uses the current reduced-motion preference for Comment anchors: %s", async (reduced) => {
    mount(Section);
    await screen.findByText("Loaded comments: 1");
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: reduced })),
    );
    const element = document.createElement("div");
    element.id = "comment-1001";
    element.scrollIntoView = vi.fn();
    document.body.appendChild(element);
    window.history.replaceState(null, "", "#comment-1001");
    fireEvent(window, new Event("hashchange"));
    expect(element.scrollIntoView).toHaveBeenCalledExactlyOnceWith({
      behavior: reduced ? "auto" : "smooth",
      block: "center",
    });
    element.remove();
  });

  it("cancels a prior anchor retry when the hash changes and cleans pending retries on unmount", async () => {
    const view = mount(Section);
    await screen.findByText("Loaded comments: 1");
    vi.useFakeTimers();
    const nodes = [1001, 1002, 1003].map((id) => {
      const node = document.createElement("div");
      node.id = "comment-" + id;
      node.scrollIntoView = vi.fn();
      return node;
    });
    window.history.replaceState(null, "", "#comment-1001");
    fireEvent(window, new Event("hashchange"));
    window.history.replaceState(null, "", "#comment-1002");
    fireEvent(window, new Event("hashchange"));
    document.body.appendChild(nodes[0]);
    document.body.appendChild(nodes[1]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(nodes[0].scrollIntoView).not.toHaveBeenCalled();
    expect(nodes[1].scrollIntoView).toHaveBeenCalledOnce();
    window.history.replaceState(null, "", "#comment-1003");
    fireEvent(window, new Event("hashchange"));
    view.unmount();
    document.body.appendChild(nodes[2]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(nodes[2].scrollIntoView).not.toHaveBeenCalled();
    for (const node of nodes) node.remove();
  });

  it("keeps signed-out readers from querying or rendering Comment data", () => {
    probe.session = null;
    mount(Section);
    expect(probe.load).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/Loaded comments/)).toBeNull();
  });
});
