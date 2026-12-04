// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PostRevisionSnapshot } from "@/features/posts/schema/post-revisions.schema";

const fixtures = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  restore: vi.fn(),
  delete: vi.fn(),
  error: vi.fn(),
  close: vi.fn(),
  applied: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/features/posts/api/post-revisions.admin.api", () => ({
  listPostRevisionsFn: fixtures.list,
  getPostRevisionFn: fixtures.detail,
  restorePostRevisionFn: fixtures.restore,
  deletePostRevisionsFn: fixtures.delete,
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({
    children,
    ...props
  }: {
    children?: ReactNode;
    [key: string]: unknown;
  }) => createElement("button", props, children),
}));
vi.mock("@/components/ui/confirmation-modal", () => ({
  default: ({
    isOpen,
    onConfirm,
    isDanger,
  }: {
    isOpen: boolean;
    onConfirm: () => void;
    isDanger?: boolean;
  }) =>
    isOpen
      ? createElement(
          "button",
          {
            type: "button",
            onClick: onConfirm,
            "data-testid": isDanger ? "confirm-delete" : "confirm-restore",
          },
          "confirm",
        )
      : null,
}));
vi.mock("@/hooks/use-delay-unmount", () => ({
  useDelayUnmount: (value: boolean) => value,
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: false, isFuwari: false }));
vi.mock("@/lib/utils", () => ({
  cn: (...values: Array<string | false | null | undefined>) =>
    values.filter(Boolean).join(" "),
  formatDate: () => "date",
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("sonner", () => ({
  toast: { error: fixtures.error, success: vi.fn() },
}));
vi.mock("./use-flare-panel", () => ({ useFlarePanel: () => null }));
vi.mock("./post-editor-history-list", () => ({
  PostEditorHistoryList: ({
    revisions,
    onSelect,
  }: {
    revisions: Array<{ id: number }>;
    onSelect: (id: number) => void;
  }) =>
    createElement(
      "button",
      {
        type: "button",
        onClick: () => onSelect(revisions[0]?.id ?? 0),
      },
      "select revision",
    ),
}));
vi.mock("./post-editor-history-preview", () => ({
  PostEditorHistoryPreview: ({
    revision,
    onRestore,
    onDelete,
  }: {
    revision: { id: number; snapshotJson: { title: string } } | null;
    onRestore: () => void;
    onDelete: () => void;
  }) =>
    createElement(
      "div",
      null,
      createElement(
        "span",
        { "data-testid": "revision-title" },
        revision?.snapshotJson.title ?? "loading",
      ),
      createElement(
        "button",
        { type: "button", onClick: onRestore },
        "restore",
      ),
      createElement(
        "button",
        { type: "button", onClick: onDelete },
        "delete revision",
      ),
    ),
}));

import { PostEditorHistoryPanel } from "./post-editor-history-panel";

const revisionSnapshot: PostRevisionSnapshot = {
  title: "Selected historical title",
  summary: "Historical summary",
  slug: "selected-history",
  status: "draft",
  publishedAt: null,
  readTimeInMinutes: 2,
  contentJson: null,
  tagIds: [1],
  categoryId: 2,
};
const restoredSnapshot: PostRevisionSnapshot = {
  title: "Server-returned current title",
  summary: "Server-returned summary",
  slug: "server-returned-current",
  status: "published",
  publishedAt: "2026-12-03T10:00:00.000Z",
  readTimeInMinutes: 5,
  contentJson: { type: "doc", content: [] },
  tagIds: [8, 9],
  categoryId: 4,
};
const revision = {
  id: 11,
  postId: 5,
  reason: "auto" as const,
  snapshotHash: "hash",
  restoredFromRevisionId: null,
  createdAt: new Date("2026-12-03T09:00:00.000Z"),
  title: revisionSnapshot.title,
  summary: revisionSnapshot.summary,
  snapshotJson: revisionSnapshot,
};
const restoredPost = {
  id: 5,
  saveToken: "restored-token",
  title: restoredSnapshot.title,
  summary: restoredSnapshot.summary,
  slug: restoredSnapshot.slug,
  status: restoredSnapshot.status,
  publishedAt: new Date(restoredSnapshot.publishedAt!),
  readTimeInMinutes: restoredSnapshot.readTimeInMinutes,
  contentJson: restoredSnapshot.contentJson,
  tags: [
    { id: 8, name: "new-a" },
    { id: 9, name: "new-b" },
  ],
  categoryId: restoredSnapshot.categoryId,
};

let client: QueryClient;
function app() {
  return createElement(
    QueryClientProvider,
    { client },
    createElement(PostEditorHistoryPanel, {
      postId: 5,
      isOpen: true,
      onClose: fixtures.close,
      currentSnapshot: revisionSnapshot,
      expectedSaveToken: "editor-token",
      allTags: [
        { id: 1, name: "old" },
        { id: 8, name: "new-a" },
        { id: 9, name: "new-b" },
      ],
      onRestoreApplied: fixtures.applied,
    }),
  );
}
async function openAction(action: "restore" | "delete revision") {
  render(app());
  await waitFor(() =>
    expect(screen.getByTestId("revision-title").textContent).toBe(
      revisionSnapshot.title,
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: action }));
  fireEvent.click(
    screen.getByTestId(
      action === "restore" ? "confirm-restore" : "confirm-delete",
    ),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  fixtures.list.mockResolvedValue([revision]);
  fixtures.detail.mockResolvedValue(revision);
  fixtures.restore.mockResolvedValue({
    error: null,
    data: { restored: false, post: restoredPost },
  });
  fixtures.delete.mockResolvedValue({
    error: null,
    data: { deletedIds: [11], deletedCount: 1 },
  });
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe("post editor history version guards", () => {
  it.each([
    true,
    false,
  ])("applies the returned snapshot and token when restored=%s", async (restored) => {
    fixtures.restore.mockResolvedValue({
      error: null,
      data: { restored, post: restoredPost },
    });
    await openAction("restore");
    await waitFor(() =>
      expect(fixtures.applied).toHaveBeenCalledWith({
        saveToken: "restored-token",
        snapshot: restoredSnapshot,
      }),
    );
    expect(fixtures.restore).toHaveBeenCalledExactlyOnceWith({
      data: { postId: 5, revisionId: 11, saveToken: "editor-token" },
    });
    expect(fixtures.close).toHaveBeenCalledOnce();
  });

  it("keeps the editor intact when restore reports a stale token", async () => {
    fixtures.restore.mockResolvedValue({
      data: null,
      error: { reason: "POST_SAVE_CONFLICT" },
    });
    await openAction("restore");
    await waitFor(() =>
      expect(fixtures.error).toHaveBeenCalledWith(
        "editor_history_toast_restore_failed",
        { description: "editor_action_post_state_changed" },
      ),
    );
    expect(fixtures.applied).not.toHaveBeenCalled();
    expect(fixtures.close).not.toHaveBeenCalled();
  });

  it("binds history deletion to the editor token without replacing its snapshot", async () => {
    await openAction("delete revision");
    await waitFor(() =>
      expect(fixtures.delete).toHaveBeenCalledExactlyOnceWith({
        data: { postId: 5, revisionIds: [11], saveToken: "editor-token" },
      }),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("confirm-delete")).toBeNull(),
    );
    expect(fixtures.applied).not.toHaveBeenCalled();
    expect(fixtures.close).not.toHaveBeenCalled();
  });

  it("keeps history and editor intact when deletion reports a stale token", async () => {
    fixtures.delete.mockResolvedValue({
      data: null,
      error: { reason: "POST_SAVE_CONFLICT" },
    });
    await openAction("delete revision");
    await waitFor(() =>
      expect(fixtures.error).toHaveBeenCalledWith(
        "editor_history_toast_delete_failed",
        { description: "editor_action_post_state_changed" },
      ),
    );
    expect(screen.getByTestId("revision-title").textContent).toBe(
      revisionSnapshot.title,
    );
    expect(fixtures.applied).not.toHaveBeenCalled();
    expect(fixtures.close).not.toHaveBeenCalled();
  });
});
