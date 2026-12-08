// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ChangeEvent, ComponentProps, ReactNode } from "react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommentEditor } from "./comment-editor";

type EditorProps = ComponentProps<typeof CommentEditor>;
const probe = vi.hoisted(() => ({
  session: null as { user: { id: string } } | null,
  load: vi.fn(),
  create: vi.fn(),
  editorLoaded: vi.fn(),
  editorProps: vi.fn(),
  ready: undefined as Promise<void> | undefined,
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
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
vi.mock("@/features/comments/queries", () => ({
  rootCommentsByTargetInfiniteQuery: (target: object, userId?: string) => ({
    queryKey: ["roots", target, userId],
    queryFn: probe.load,
    initialPageParam: 0,
    getNextPageParam: () => undefined,
  }),
  repliesByRootIdInfiniteQuery: (target: object, rootId: number) => ({
    queryKey: ["replies", target, rootId],
    queryFn: async () => ({ items: [], total: 0 }),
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
vi.mock("./comment-item", () => ({
  CommentItem: ({ onReply }: { onReply?: () => void }) =>
    createElement("button", { onClick: onReply }, "Reply to author"),
}));
// Observe module evaluation, retaining the real section -> list -> reply form graph.
vi.mock("./comment-editor", async () => {
  probe.editorLoaded();
  await probe.ready;
  const { useState } = await import("react");
  return {
    CommentEditor: (props: EditorProps) => {
      probe.editorProps(props);
      const [draft, setDraft] = useState("");
      return createElement(
        "div",
        null,
        createElement("textarea", {
          "aria-label": props.autoFocus ? "Reply draft" : "Comment draft",
          autoFocus: props.autoFocus,
          value: draft,
          onChange: (event: ChangeEvent<HTMLTextAreaElement>) =>
            setDraft(event.target.value),
        }),
        createElement(
          "button",
          {
            disabled: props.isSubmitting,
            onClick: () => void props.onSubmit({ type: "doc", content: [] }),
          },
          props.submitLabel ?? "comments_editor_submit",
        ),
        props.onCancel
          ? createElement("button", { onClick: props.onCancel }, "Cancel reply")
          : null,
      );
    },
  };
});

import { CommentSection } from "./comment-section";

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

describe("Flare comment editor demand loading", () => {
  it("does not load for anonymous reading and mounts the editor with unchanged props for login and replies", async () => {
    let release!: () => void;
    probe.ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    probe.load.mockResolvedValue({
      items: [{ id: 1, user: { name: "Author" }, replyCount: 0 }],
      total: 1,
    });
    probe.create.mockResolvedValue({});
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    clients.push(client);
    const section = () =>
      createElement(
        QueryClientProvider,
        { client },
        createElement(CommentSection, { postId: 7 }),
      );
    const view = render(section());
    await act(async () => {});
    expect(screen.getByRole("link", { name: "comments_login" })).toBeTruthy();
    expect(probe.editorLoaded).not.toHaveBeenCalled();
    expect(probe.load).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();

    probe.session = { user: { id: "reader" } };
    view.rerender(section());
    expect((await screen.findByRole("status")).getAttribute("aria-busy")).toBe("true");
    await waitFor(() => expect(probe.editorLoaded).toHaveBeenCalledOnce());
    await act(async () => release());
    const draft = await screen.findByRole("textbox", { name: "Comment draft" });
    expect(probe.editorProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ onSubmit: expect.any(Function), isSubmitting: false }),
    );
    fireEvent.change(draft, { target: { value: "Keep my current draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Reply to author" }));
    const reply = await screen.findByRole("textbox", { name: "Reply draft" });
    expect(document.activeElement).toBe(reply);
    expect(probe.editorProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        autoFocus: true,
        isSubmitting: false,
        onCancel: expect.any(Function),
        submitLabel: "comments_editor_submit_reply",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "comments_editor_submit_reply" }));
    await waitFor(() => expect(probe.create).toHaveBeenCalledWith({
      data: { postId: 7, content: { type: "doc", content: [] }, rootId: 1, replyToCommentId: 1 },
    }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel reply" }));
    expect(screen.queryByRole("textbox", { name: "Reply draft" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Comment draft" })).toBe(draft);
    expect((draft as HTMLTextAreaElement).value).toBe("Keep my current draft");
    expect(probe.editorLoaded).toHaveBeenCalledOnce();
  });
});
