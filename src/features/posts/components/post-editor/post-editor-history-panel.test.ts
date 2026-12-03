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
  deletePostRevisionsFn: vi.fn(),
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({
    children,
    ...props
  }: {
    children?: React.ReactNode;
    [key: string]: unknown;
  }) => createElement("button", props, children),
}));
vi.mock("@/components/ui/confirmation-modal", () => ({
  default: ({
    isOpen,
    onConfirm,
  }: {
    isOpen: boolean;
    onConfirm: () => void;
  }) =>
    isOpen
      ? createElement(
          "button",
          {
            type: "button",
            onClick: onConfirm,
            "data-testid": "confirm-restore",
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
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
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
      { type: "button", onClick: () => onSelect(revisions[0]?.id ?? 0) },
      "select revision",
    ),
}));
vi.mock("./post-editor-history-preview", () => ({
  PostEditorHistoryPreview: ({
    revision,
    onRestore,
  }: {
    revision: { snapshotJson: { title: string } } | null;
    onRestore: () => void;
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
      allTags: [
        { id: 1, name: "old" },
        { id: 8, name: "new-a" },
        { id: 9, name: "new-b" },
      ],
      onRestoreApplied: fixtures.applied,
    }),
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
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe("post editor history restore response", () => {
  it("applies the server-returned post snapshot instead of the selected history snapshot", async () => {
    render(app());
    await waitFor(() =>
      expect(screen.getByTestId("revision-title").textContent).toBe(
        revisionSnapshot.title,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "restore" }));
    fireEvent.click(screen.getByTestId("confirm-restore"));

    await waitFor(() =>
      expect(fixtures.applied).toHaveBeenCalledWith({
        snapshot: {
          title: restoredSnapshot.title,
          summary: restoredSnapshot.summary,
          slug: restoredSnapshot.slug,
          status: restoredSnapshot.status,
          publishedAt: restoredSnapshot.publishedAt,
          readTimeInMinutes: restoredSnapshot.readTimeInMinutes,
          contentJson: restoredSnapshot.contentJson,
          tagIds: restoredSnapshot.tagIds,
          categoryId: restoredSnapshot.categoryId,
        },
      }),
    );
    expect(fixtures.restore).toHaveBeenCalledWith({
      data: { postId: 5, revisionId: 11 },
    });
    expect(fixtures.close).toHaveBeenCalledOnce();
  });
});
