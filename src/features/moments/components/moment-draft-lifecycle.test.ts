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
import type { JSONContent } from "@tiptap/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MomentsPageProps } from "@/features/theme/contract/pages/moments";
import type { MomentUpdateReceipt } from "../moment-management";
import type { MomentWithStats } from "../moments.schema";

// Real lazy editor and three-theme route integration can cold-load on slow runners.
vi.setConfig({ testTimeout: 15_000 });

const routeProbe = vi.hoisted(() => ({
  update: vi.fn(),
  readPage: vi.fn(),
  navigate: vi.fn(),
  render: (_props: MomentsPageProps): ReactNode => null,
}));
vi.mock("@/features/auth/queries", () => ({
  sessionQuery: {
    queryKey: ["moment-receipt-session"],
    queryFn: async () => null,
    staleTime: Infinity,
  },
}));
vi.mock("@/features/moments/api/moments.user.api", () => ({
  getPublicMomentsPageFn: routeProbe.readPage,
  getMomentLikeStateFn: async () => ({ likedIds: [], likeCounts: {} }),
  getMomentPageFn: vi.fn(),
  toggleMomentLikeFn: vi.fn(),
}));
vi.mock("@theme", () => ({
  default: {
    MomentsPageSkeleton: () => null,
    MomentsPage: (props: MomentsPageProps) => routeProbe.render(props),
  },
}));

type TestEditor = {
  isDestroyed: boolean;
  readonly isEmpty: boolean;
  isActive: () => boolean;
  getJSON: () => JSONContent;
  subscribe: (listener: () => void) => () => void;
  commands: {
    clearContent: () => void;
    setContent: (content: JSONContent) => void;
  };
};

// Keep the real MomentEditor, Markdown hook, and six themed callers together.
// Tiptap's browser surface, Markdown conversion, and unrelated rendering are substituted.
vi.mock("@tiptap/react", async () => {
  const { createElement, useEffect, useState, useSyncExternalStore } =
    await import("react");
  const textOf = (content: JSONContent): string =>
    content.text ?? content.content?.map(textOf).join("") ?? "";
  const doc = (text: string): JSONContent => ({
    type: "doc",
    content: text
      ? [{ type: "paragraph", content: [{ type: "text", text }] }]
      : [],
  });
  return {
    useEditor: (options: {
      content: JSONContent | string;
      onCreate?: (event: { editor: TestEditor }) => void;
      onDestroy?: () => void;
    }) => {
      const [editor] = useState<TestEditor>(() => {
        let content =
          typeof options.content === "string"
            ? doc(options.content)
            : options.content;
        const listeners = new Set<() => void>();
        const setContent = (next: JSONContent) => {
          content = next;
          for (const listener of listeners) listener();
        };
        return {
          isDestroyed: false,
          get isEmpty() {
            return textOf(content) === "";
          },
          isActive: () => false,
          getJSON: () => content,
          subscribe: (listener) => {
            listeners.add(listener);
            return () => {
              listeners.delete(listener);
            };
          },
          commands: { clearContent: () => setContent(doc("")), setContent },
        };
      });
      useEffect(() => {
        editor.isDestroyed = false;
        options.onCreate?.({ editor });
        return () => {
          editor.isDestroyed = true;
          options.onDestroy?.();
        };
      }, [editor]);
      return editor;
    },
    useEditorState: <T>({
      editor,
      selector,
    }: {
      editor: TestEditor;
      selector: (context: { editor: TestEditor }) => T;
    }): T => {
      useSyncExternalStore(editor.subscribe, editor.getJSON, editor.getJSON);
      return selector({ editor });
    },
    EditorContent: ({ editor }: { editor: TestEditor }) => {
      const content = useSyncExternalStore(
        editor.subscribe,
        editor.getJSON,
        editor.getJSON,
      );
      return createElement("textarea", {
        "aria-label": "Rich Moment body",
        value: textOf(content),
        onChange: (event: { target: { value: string } }) =>
          editor.commands.setContent(doc(event.target.value)),
      });
    },
  };
});
vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
  useSearch: () => ({}),
  createFileRoute: () => (options: unknown) => ({
    options,
    fullPath: "/_public/moments",
    useSearch: () => ({}),
  }),
  useNavigate: () => routeProbe.navigate,
  redirect: (options: unknown) => options,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/lib/utils", () => ({
  cn: (...values: unknown[]) =>
    values.filter((value) => typeof value === "string").join(" "),
  formatDate: () => "date",
}));
vi.mock("@/lib/markdown/markdown-paste-handler", () => ({
  createMarkdownPasteHandler: () => () => false,
}));
vi.mock("@/features/import-export/utils/markdown-parser", () => ({
  markdownToJsonContent: async (text: string): Promise<JSONContent> => ({
    type: "doc",
    content: text
      ? [{ type: "paragraph", content: [{ type: "text", text }] }]
      : [],
  }),
}));
vi.mock("@/features/import-export/utils/markdown-serializer", () => ({
  jsonContentToMarkdown: (content: JSONContent) =>
    content.content?.[0]?.content?.[0]?.text ?? "",
}));
vi.mock("@/features/moments/components/moment-editor-config", () => ({
  getMomentExtensions: () => [],
  collectImageUrls: () => [],
}));
vi.mock("@/features/moments/components/moment-render", () => ({
  renderMomentReact: () => null,
}));
vi.mock("@/features/moments/components/moment-video", () => ({
  MomentVideo: () => null,
}));
vi.mock("@/components/content/zoomable-content-image", () => ({
  ZoomableContentImage: () => null,
}));
vi.mock("@/components/ui/confirmation-modal", () => ({ default: () => null }));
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
  () => ({ CommentSection: () => null }),
);
vi.mock(
  "@/features/theme/themes/flare/components/comments/view/comment-section",
  () => ({ CommentSection: () => null }),
);
vi.mock(
  "@/features/theme/themes/fuwari/components/comments/view/comment-section",
  () => ({ FuwariCommentSection: () => null }),
);

vi.mock("@/features/moments/api/moments.admin.api", () => ({
  updateMomentFn: routeProbe.update,
  createMomentFn: vi.fn(),
  deleteMomentFn: vi.fn(),
  getMomentForEditFn: vi.fn(async () => ({
    data: { ...moment, saveToken: "edit-baseline" },
    error: null,
  })),
}));

import { MomentCard as DefaultCard } from "@/features/theme/themes/default/pages/moments/moment-card";
import { MomentComposer as DefaultComposer } from "@/features/theme/themes/default/pages/moments/moment-composer";
import { MomentCard as FlareCard } from "@/features/theme/themes/flare/pages/moments/moment-card";
import { MomentComposer as FlareComposer } from "@/features/theme/themes/flare/pages/moments/moment-composer";
import { MomentCard as FuwariCard } from "@/features/theme/themes/fuwari/pages/moments/moment-card";
import { MomentComposer as FuwariComposer } from "@/features/theme/themes/fuwari/pages/moments/moment-composer";
import { Route } from "@/routes/_public/moments";
import { getMomentForEditFn } from "../api/moments.admin.api";
import { publicMomentsPageQuery } from "../queries";
import { MomentEditor } from "./moment-editor";

afterEach(cleanup);
function deferred<T = boolean>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function doc(text: string): JSONContent {
  return {
    type: "doc",
    content: text
      ? [{ type: "paragraph", content: [{ type: "text", text }] }]
      : [],
  };
}
const oldVideo = "https://cdn.example.com/submitted.mp4";
const nextVideo = "https://cdn.example.com/next.mp4";
const moment: MomentWithStats & { videoUrl: string } = {
  id: 7,
  authorUserId: "owner",
  content: doc("published"),
  images: [],
  videoUrl: oldVideo,
  createdAt: new Date("2026-11-30T00:00:00Z"),
  updatedAt: new Date("2026-11-30T00:00:00Z"),
  author: { id: "owner", name: "Owner", image: null },
  likeCount: 0,
  commentCount: 0,
  isLiked: false,
};
type Mode = "rich" | "markdown";
function body(mode: Mode): HTMLTextAreaElement {
  return mode === "rich"
    ? screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Rich Moment body",
      })
    : screen.getByPlaceholderText<HTMLTextAreaElement>(
        "moments_composer_placeholder",
      );
}
function typeBody(mode: Mode, text: string) {
  fireEvent.change(body(mode), { target: { value: text } });
}
function submit() {
  fireEvent.click(
    screen.getByRole("button", {
      name: /^moments_(composer_submit|edit_submit)$/,
    }),
  );
}
async function ready(mode: Mode) {
  // The first themed caller suspends while its real shared editor loads.
  await screen.findByRole(
    "textbox",
    { name: "Rich Moment body" },
    { timeout: 5000 },
  );
  if (mode === "markdown")
    fireEvent.click(screen.getByTitle("editor_mode_markdown"));
}
async function complete(pending: ReturnType<typeof deferred<boolean>>) {
  await act(async () => {
    pending.resolve(true);
    await pending.promise;
  });
}
function openEdit(container: HTMLElement) {
  const pencil = container.querySelector("svg.lucide-pencil");
  const button = pencil?.closest("button");
  if (!button) throw new Error("Moment edit control missing");
  fireEvent.click(button);
}

const changes = [
  ["rich", "body"],
  ["rich", "video"],
  ["markdown", "body"],
  ["markdown", "video"],
] as const;
describe.each([
  ["Default", DefaultComposer, DefaultCard],
  ["Flare", FlareComposer, FlareCard],
  ["Fuwari", FuwariComposer, FuwariCard],
] as const)("%s Moment caller integration", (_theme, Composer, Card) => {
  it.each(changes)(
    "retains newer %s composer %s until the next save",
    async (mode, field) => {
      const pending = deferred();
      const onCreate = vi
        .fn()
        .mockImplementationOnce(() => pending.promise)
        .mockResolvedValue(true);
      render(createElement(Composer, { onCreate }));
      await ready(mode);
      typeBody(mode, "submitted");
      fireEvent.change(screen.getByLabelText("moments_video_input_label"), {
        target: { value: oldVideo },
      });
      submit();
      await waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
      if (field === "body") typeBody(mode, "next draft");
      else
        fireEvent.change(screen.getByLabelText("moments_video_input_label"), {
          target: { value: nextVideo },
        });
      await complete(pending);
      const expectedText = field === "body" ? "next draft" : "submitted";
      const expectedVideo = field === "video" ? nextVideo : oldVideo;
      expect(body(mode).value).toBe(expectedText);
      expect(
        (screen.getByLabelText("moments_video_input_label") as HTMLInputElement)
          .value,
      ).toBe(expectedVideo);
      expect(onCreate).toHaveBeenNthCalledWith(
        1,
        doc("submitted"),
        [],
        oldVideo,
      );
      submit();
      await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(2));
      expect(onCreate).toHaveBeenLastCalledWith(
        doc(expectedText),
        [],
        expectedVideo,
      );
      await waitFor(() => expect(body(mode).value).toBe(""));
      expect(
        (screen.getByLabelText("moments_video_input_label") as HTMLInputElement)
          .value,
      ).toBe("");
      // These composer cases also load the real lazy shared editor on a cold worker.
    },
    15_000,
  );

  it.each(
    changes,
  )("keeps a newer %s edited %s mounted after an older update succeeds", async (mode, field) => {
    const pending = deferred<MomentUpdateReceipt>();
    const onUpdate = vi
      .fn()
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValue({ saved: true, saveToken: "next-token" });
    const view = render(
      createElement(Card, {
        moment,
        isAdmin: true,
        isSuperAdmin: true,
        currentUserId: "owner",
        onUpdate,
        onDelete: async () => ({ deleted: true as const }),
        onToggleLike: async () => true,
      }),
    );
    openEdit(view.container);
    await ready(mode);
    typeBody(mode, "submitted");
    submit();
    await waitFor(() => expect(onUpdate).toHaveBeenCalledOnce());
    if (field === "body") typeBody(mode, "next draft");
    else
      fireEvent.change(screen.getByLabelText("moments_video_input_label"), {
        target: { value: nextVideo },
      });
    // Simulate the route's awaited refetch returning the older saved content.
    view.rerender(
      createElement(Card, {
        moment: { ...moment, content: doc("submitted") },
        isAdmin: true,
        isSuperAdmin: true,
        currentUserId: "owner",
        onUpdate,
        onDelete: async () => ({ deleted: true as const }),
        onToggleLike: async () => true,
      }),
    );
    await act(async () =>
      pending.resolve({ saved: true, saveToken: "saved-token" }),
    );
    const expectedText = field === "body" ? "next draft" : "submitted";
    const expectedVideo = field === "video" ? nextVideo : oldVideo;
    expect(body(mode).value).toBe(expectedText);
    expect(
      (screen.getByLabelText("moments_video_input_label") as HTMLInputElement)
        .value,
    ).toBe(expectedVideo);
    submit();
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(2));
    expect(onUpdate).toHaveBeenLastCalledWith(
      7,
      doc(expectedText),
      [],
      expectedVideo,
      "saved-token",
    );
    await waitFor(() =>
      expect(screen.queryByLabelText("moments_video_input_label")).toBeNull(),
    );
  });

  it("blocks reopening until a cancelled request settles and permits a fresh edit session", async () => {
    const pending = deferred<MomentUpdateReceipt>();
    const onUpdate = vi.fn(() => pending.promise);
    const view = render(
      createElement(Card, {
        moment,
        isAdmin: true,
        isSuperAdmin: true,
        currentUserId: "owner",
        onUpdate,
        onDelete: async () => ({ deleted: true as const }),
        onToggleLike: async () => true,
      }),
    );
    openEdit(view.container);
    await ready("rich");
    const oldBody = body("rich");
    submit();
    await waitFor(() => expect(onUpdate).toHaveBeenCalledOnce());
    fireEvent.click(
      screen.getByRole("button", { name: "comments_editor_cancel" }),
    );
    await waitFor(() => expect(oldBody.isConnected).toBe(false));
    const edit = screen.getByRole<HTMLButtonElement>("button", {
      name: "announcements_actions_edit",
    });
    expect(edit.disabled).toBe(true);
    await act(async () =>
      pending.resolve({ saved: true, saveToken: "cancelled-token" }),
    );
    await waitFor(() => expect(edit.disabled).toBe(false));
    await act(async () => fireEvent.click(edit));
    await ready("rich");
    expect(body("rich")).not.toBe(oldBody);
    await act(async () => typeBody("rich", "new session"));
    expect(body("rich").value).toBe("new session");
    expect(screen.getByLabelText("moments_video_input_label")).toBeTruthy();
  });
});

describe("shared Moment editor completion", () => {
  it("locks repeated rich submissions and mode switching before the caller rerenders", async () => {
    const pending = deferred();
    const onSubmit = vi.fn(() => pending.promise);
    const onSaved = vi.fn();
    render(
      createElement(MomentEditor, {
        initialContent: doc("draft"),
        onSubmit,
        onSaved,
      }),
    );
    submit();
    submit();
    fireEvent.click(screen.getByTitle("editor_mode_markdown"));
    expect(
      screen.queryByPlaceholderText("moments_composer_placeholder"),
    ).toBeNull();
    expect(onSubmit).toHaveBeenCalledOnce();
    await complete(pending);
    expect(body("rich").value).toBe("");
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it.each([
    "business failure",
    "rejection",
  ] as const)("retains the complete draft after a %s and allows retry", async (failure) => {
    const onSubmit =
      failure === "rejection"
        ? vi
            .fn()
            .mockRejectedValueOnce(new Error("save failed"))
            .mockResolvedValue(true)
        : vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const onSaved = vi.fn();
    render(
      createElement(MomentEditor, {
        initialContent: doc("draft"),
        onSubmit,
        onSaved,
      }),
    );
    await act(async () => {
      submit();
    });
    expect(body("rich").value).toBe("draft");
    expect(onSaved).not.toHaveBeenCalled();
    await act(async () => {
      submit();
    });
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("finishes an unchanged video-only Markdown draft", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    const onSaved = vi.fn();
    render(
      createElement(MomentEditor, {
        onSubmit,
        onSaved,
        allowEmpty: true,
        draftKey: oldVideo,
      }),
    );
    await ready("markdown");
    await act(async () => {
      submit();
    });
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(doc(""));
    expect(onSaved).toHaveBeenCalledOnce();
  });

  it("ignores completion after the editor unmounts", async () => {
    const pending = deferred();
    const onSaved = vi.fn();
    const view = render(
      createElement(MomentEditor, {
        initialContent: doc("draft"),
        onSubmit: () => pending.promise,
        onSaved,
      }),
    );
    submit();
    view.unmount();
    await complete(pending);
    expect(onSaved).not.toHaveBeenCalled();
  });
});

// Keep the actual route callbacks, shared management hook and real MomentEditor
// together: a constant-true caller cannot prove that a receipt advances its CAS token.
describe.each([
  ["Default", DefaultCard],
  ["Flare", FlareCard],
  ["Fuwari", FuwariCard],
] as const)("%s real route update receipts", (_theme, Card) => {
  it.each([
    "rich",
    "markdown",
  ] as const)("preserves pending %s drafts, chains own tokens and rejects an external update", async (mode) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    const first = deferred<{ error: null; data: { saveToken: string } }>();
    const second = deferred<{ error: null; data: { saveToken: string } }>();
    let publicMoment = moment;
    const page = () => ({
      items: [publicMoment],
      total: 1,
      offset: 0,
      limit: 5,
      hasPrevPage: false,
      hasNextPage: false,
    });
    routeProbe.update
      .mockReset()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
      .mockResolvedValue({ error: { reason: "CONFLICT" }, data: null });
    routeProbe.readPage.mockReset().mockImplementation(async () => page());
    vi.mocked(getMomentForEditFn)
      .mockClear()
      .mockResolvedValue({
        error: null,
        data: { ...moment, content: doc("protected current"), saveToken: "t0" },
      });
    routeProbe.render = (props) =>
      createElement(Card, {
        moment: props.moments[0],
        isAdmin: props.isAdmin,
        isSuperAdmin: props.isSuperAdmin,
        currentUserId: props.currentUserId,
        onUpdate: props.onUpdateMoment,
        onDelete: props.onDeleteMoment,
        onToggleLike: props.onToggleLike,
      });
    client.setQueryData(["moment-receipt-session"], {
      user: { id: "owner", role: "admin", isSuperAdmin: false },
    });
    const pageKey = publicMomentsPageQuery({ offset: 0, limit: 5 }).queryKey;
    client.setQueryData(pageKey, page());
    const Component = Route.options.component as React.ComponentType;
    const view = render(
      createElement(QueryClientProvider, { client }, createElement(Component)),
    );
    try {
      openEdit(view.container);
      await ready(mode);
      expect(body(mode).value).toBe("protected current");
      typeBody(mode, "submitted A");
      submit();
      await waitFor(() => expect(routeProbe.update).toHaveBeenCalledTimes(1));
      expect(routeProbe.update).toHaveBeenNthCalledWith(1, {
        data: {
          id: 7,
          content: doc("submitted A"),
          images: [],
          videoUrl: oldVideo,
          saveToken: "t0",
        },
      });
      typeBody(mode, "newer B");
      fireEvent.change(screen.getByLabelText("moments_video_input_label"), {
        target: { value: nextVideo },
      });
      publicMoment = { ...moment, content: doc("submitted A") };
      await act(async () =>
        first.resolve({ error: null, data: { saveToken: "t1" } }),
      );
      await waitFor(() =>
        expect(
          (
            screen.getByRole("button", {
              name: "moments_edit_submit",
            }) as HTMLButtonElement
          ).disabled,
        ).toBe(false),
      );
      expect(body(mode).value).toBe("newer B");
      expect(
        (screen.getByLabelText("moments_video_input_label") as HTMLInputElement)
          .value,
      ).toBe(nextVideo);
      submit();
      await waitFor(() => expect(routeProbe.update).toHaveBeenCalledTimes(2));
      expect(routeProbe.update).toHaveBeenNthCalledWith(2, {
        data: {
          id: 7,
          content: doc("newer B"),
          images: [],
          videoUrl: nextVideo,
          saveToken: "t1",
        },
      });
      typeBody(mode, "newer C");
      publicMoment = {
        ...moment,
        content: doc("newer B"),
        videoUrl: nextVideo,
      };
      await act(async () =>
        second.resolve({ error: null, data: { saveToken: "t2" } }),
      );
      await waitFor(() =>
        expect(
          (
            screen.getByRole("button", {
              name: "moments_edit_submit",
            }) as HTMLButtonElement
          ).disabled,
        ).toBe(false),
      );
      expect(body(mode).value).toBe("newer C");
      // An external writer's public refetch must never rebase this dirty session.
      publicMoment = { ...moment, content: doc("external D") };
      await act(async () => {
        client.setQueryData(pageKey, page());
      });
      submit();
      await waitFor(() => expect(routeProbe.update).toHaveBeenCalledTimes(3));
      await waitFor(() =>
        expect(
          (
            screen.getByRole("button", {
              name: "moments_edit_submit",
            }) as HTMLButtonElement
          ).disabled,
        ).toBe(false),
      );
      expect(body(mode).value).toBe("newer C");
      submit();
      await waitFor(() => expect(routeProbe.update).toHaveBeenCalledTimes(4));
      for (const nth of [3, 4])
        expect(routeProbe.update).toHaveBeenNthCalledWith(nth, {
          data: {
            id: 7,
            content: doc("newer C"),
            images: [],
            videoUrl: nextVideo,
            saveToken: "t2",
          },
        });
      expect(routeProbe.readPage).toHaveBeenCalledTimes(2);
      expect(vi.mocked(getMomentForEditFn)).toHaveBeenCalledExactlyOnceWith({
        data: { id: 7 },
      });
    } finally {
      view.unmount();
      client.clear();
      routeProbe.render = () => null;
      vi.mocked(getMomentForEditFn)
        .mockClear()
        .mockResolvedValue({
          error: null,
          data: { ...moment, saveToken: "edit-baseline" },
        });
    }
  }, 30_000);
});
