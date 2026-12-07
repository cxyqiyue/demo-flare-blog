// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { JSONContent } from "@tiptap/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PostRevisionSnapshot } from "@/features/posts/schema/post-revisions.schema";
import type { PostEditorData } from "./types";

// Allow the real lazy editor to cold-load before exercising debounce boundaries.
vi.setConfig({ testTimeout: 15_000 });

const probe = vi.hoisted(() => ({
  theme: "flare",
  published: vi.fn(),
  history: null as {
    expectedSaveToken?: string;
    currentSnapshot: PostRevisionSnapshot;
    onRestoreApplied: (input: {
      snapshot: PostRevisionSnapshot;
      saveToken?: string;
    }) => void;
  } | null,
  parse: vi.fn(
    async (text: string): Promise<JSONContent> => ({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    }),
  ),
}));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return probe.theme === "flare";
  },
  get isFuwari() {
    return probe.theme === "fuwari";
  },
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: [] }) }));
vi.mock("@tanstack/react-router", () => ({
  useBlocker: () => ({ status: "idle" }),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/features/import-export/utils/markdown-parser", () => ({
  markdownToJsonContent: probe.parse,
}));
vi.mock("@/features/import-export/utils/markdown-serializer", () => ({
  jsonContentToMarkdown: () => "initial markdown",
}));
vi.mock("@/features/posts/editor/config", () => ({ extensions: [] }));
vi.mock("@/features/tags/queries", () => ({
  tagsAdminQueryOptions: () => ({}),
}));
vi.mock("@/components/tiptap-editor", () => ({ Editor: () => null }));
vi.mock("@/components/breadcrumbs", () => ({ Breadcrumbs: () => null }));
vi.mock("@/components/ui/confirmation-modal", () => ({ default: () => null }));
vi.mock("@/features/categories/components/category-select", () => ({
  CategorySelect: () => null,
}));
vi.mock(
  "@/features/theme/themes/default/components/content/content-renderer",
  () => ({ ContentRenderer: () => null }),
);
vi.mock(
  "@/features/theme/themes/flare/components/content/content-renderer",
  () => ({ ContentRenderer: () => null }),
);
vi.mock("./ai-article-panel", () => ({ AiArticlePanel: () => null }));
vi.mock("./editor-table-of-contents", () => ({
  EditorTableOfContents: () => null,
}));
vi.mock("./post-editor-history-panel", () => ({
  PostEditorHistoryPanel: (props: NonNullable<typeof probe.history>) => {
    probe.history = props;
    return null;
  },
}));
vi.mock("./post-editor-status-bar", () => ({
  PostEditorStatusBar: () => null,
}));
vi.mock("./post-editor-metadata", () => ({
  PostEditorMetadata: ({
    post,
    onPostChange,
  }: {
    post: PostEditorData;
    onPostChange: (change: Partial<PostEditorData>) => void;
  }) =>
    createElement(
      "div",
      null,
      createElement("span", { "data-testid": "tags" }, post.tagIds.join(",")),
      createElement(
        "span",
        { "data-testid": "post-state" },
        JSON.stringify(post),
      ),
      createElement(
        "button",
        { onClick: () => onPostChange({ tagIds: [2] }) },
        "tags two",
      ),
      createElement(
        "button",
        { onClick: () => onPostChange({ tagIds: [1] }) },
        "tags one",
      ),
      createElement(
        "button",
        {
          onClick: () =>
            onPostChange({
              visibility: "private",
              passwordHint: "current hint",
            }),
        },
        "make private",
      ),
    ),
}));
vi.mock("./hooks", async () => {
  const { useAutoSave } = await import("./hooks/use-auto-save");
  return {
    useAutoSave,
    usePostActions: ({
      saveBeforePublish,
    }: {
      saveBeforePublish: () => Promise<PostEditorData>;
    }) => ({
      handleProcessData: async () => {
        const post = await saveBeforePublish();
        probe.published(post);
      },
      processState: "IDLE",
      isDirty: true,
      contentStats: { chars: 0, words: 0 },
    }),
  };
});

import { PostEditor } from "./index";
import { defaultPostData } from "./types";

beforeEach(() => {
  vi.useFakeTimers();
  probe.theme = "flare";
  probe.history = null;
  probe.published.mockClear();
  probe.parse.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function postState(): PostEditorData {
  return JSON.parse(screen.getByTestId("post-state").textContent ?? "{}");
}

describe("Post editor latest draft boundaries", () => {
  it("publishes Markdown typed before the conversion debounce fires", async () => {
    const onSave = vi.fn().mockResolvedValue({ saveToken: "saved-token" });
    render(
      createElement(PostEditor, {
        initialData: {
          ...defaultPostData,
          id: 7,
          tagIds: [1],
          saveToken: "loaded-token",
        },
        onSave,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "editor_mode_markdown" }),
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: "editor_mode_markdown" }),
      { target: { value: "newest markdown" } },
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "editor_header_publish" }),
      );
    });
    expect(onSave).toHaveBeenCalledOnce();
    const saved = onSave.mock.calls[0][0] as PostEditorData;
    expect(saved.saveToken).toBe("loaded-token");
    expect(JSON.stringify(saved.contentJson)).toContain("newest markdown");
    expect(probe.published).toHaveBeenCalledWith(
      expect.objectContaining({
        saveToken: "saved-token",
        contentJson: saved.contentJson,
      }),
    );
    expect(probe.history?.expectedSaveToken).toBe("saved-token");
  });

  it("does not replace a local tag edit with an older save acknowledgement", () => {
    const initialData = { ...defaultPostData, id: 7, tagIds: [1] };
    const onSave = vi.fn();
    const view = render(createElement(PostEditor, { initialData, onSave }));
    fireEvent.click(screen.getByText("tags two"));
    fireEvent.click(screen.getByText("tags one"));
    view.rerender(
      createElement(PostEditor, {
        initialData: { ...initialData, tagIds: [2] },
        onSave,
      }),
    );
    expect(screen.getByTestId("tags").textContent).toBe("1");
  });

  it("keeps parsing until Markdown is current when input changes during conversion", async () => {
    let finish!: (json: JSONContent) => void;
    probe.parse.mockImplementationOnce(
      () =>
        new Promise((yes) => {
          finish = yes;
        }),
    );
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      createElement(PostEditor, {
        initialData: { ...defaultPostData, id: 7 },
        onSave,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "editor_mode_markdown" }),
    );
    const textarea = screen.getByRole("textbox", {
      name: "editor_mode_markdown",
    });
    fireEvent.change(textarea, { target: { value: "first source" } });
    fireEvent.click(
      screen.getByRole("button", { name: "editor_header_publish" }),
    );
    fireEvent.change(textarea, { target: { value: "last source" } });
    await act(async () => {
      finish({ type: "doc" });
    });
    expect(JSON.stringify(onSave.mock.calls[0][0].contentJson)).toContain(
      "last source",
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("allows an explicit save before debounce, locks it in flight, and reports the acknowledgement", async () => {
    let finish!: (result: { saveToken: string }) => void;
    const onSave = vi.fn(
      () =>
        new Promise<{ saveToken: string }>((yes) => {
          finish = yes;
        }),
    );
    render(
      createElement(PostEditor, {
        initialData: { ...defaultPostData, id: 7, saveToken: "loaded-token" },
        onSave,
      }),
    );
    const save = screen.getByRole("button", {
      name: "editor_save_now",
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(
      screen.getByRole("textbox", { name: "editor_title_placeholder" }),
      { target: { value: "manual save title" } },
    );
    expect(save.disabled).toBe(false);
    expect(screen.getByRole("status").textContent).toBe(
      "editor_status_unsaved",
    );
    await act(async () => {
      fireEvent.click(save);
    });
    expect(onSave).toHaveBeenCalledOnce();
    expect(save.disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("editor_status_saving");
    await act(async () => {
      finish({ saveToken: "manual-token" });
    });
    expect(save.disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("editor_status_synced");
    expect(probe.history?.expectedSaveToken).toBe("manual-token");
  });

  it("retains the draft and conflict reason when an explicit save is rejected", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("POST_SAVE_CONFLICT"));
    render(
      createElement(PostEditor, {
        initialData: { ...defaultPostData, id: 7, saveToken: "loaded-token" },
        onSave,
      }),
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: "editor_title_placeholder" }),
      { target: { value: "my unsaved draft" } },
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "editor_save_now" }));
    });
    expect(screen.getByRole("alert").textContent).toBe(
      "editor_action_post_state_changed",
    );
    expect(postState()).toMatchObject({
      title: "my unsaved draft",
      saveToken: "loaded-token",
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(onSave).toHaveBeenCalledOnce();
  });

  it.each([
    "flare",
    "default",
    "fuwari",
  ])("uses the restored token and current privacy metadata in %s", async (theme) => {
    probe.theme = theme;
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      createElement(PostEditor, {
        initialData: { ...defaultPostData, id: 7, saveToken: "loaded-token" },
        onSave,
      }),
    );
    fireEvent.click(screen.getByText("make private"));
    const history = probe.history;
    expect(history?.expectedSaveToken).toBe("loaded-token");
    await act(async () => {
      history?.onRestoreApplied({
        snapshot: { ...history.currentSnapshot, title: "restored title" },
        saveToken: "restored-token",
      });
    });
    expect(postState()).toMatchObject({
      title: "restored title",
      saveToken: "restored-token",
      visibility: "private",
      passwordHint: "current hint",
    });
    expect(probe.history?.expectedSaveToken).toBe("restored-token");
    fireEvent.click(screen.getByText("tags two"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0][0].saveToken).toBe("restored-token");
  });
});
