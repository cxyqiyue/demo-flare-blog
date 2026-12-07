// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PostEditorProps } from "@/features/posts/components/post-editor/types";
import { Route } from "@/routes/admin/posts/edit.$id";

const mocks = vi.hoisted(() => ({
  queryData: new Map<string, unknown>(),
  editorProps: undefined as PostEditorProps | undefined,
  update: vi.fn(),
  invalidate: vi.fn(),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: readonly unknown[] }) => ({
    data: mocks.queryData.get(JSON.stringify(queryKey)),
  }),
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useParams: () => ({ id: "42" }),
  }),
}));
vi.mock("@/features/posts/components/post-editor", () => ({
  PostEditor: (props: PostEditorProps) => {
    mocks.editorProps = props;
    return null;
  },
}));
vi.mock("@/features/posts/components/post-editor/post-editor-skeleton", () => ({
  PostEditorSkeleton: () => null,
}));
vi.mock("@/features/posts/api/posts.admin.api", () => ({
  updatePostFn: mocks.update,
}));
vi.mock("@/features/posts/queries", () => ({
  postByIdQuery: (id: number) => ({ queryKey: ["posts", "detail", id] }),
  POSTS_KEYS: {
    detail: (id: number) => ["posts", "detail", id],
    lists: ["posts", "list"],
    adminLists: ["posts", "admin-list"],
    counts: ["posts", "count"],
  },
}));
vi.mock("@/features/tags/queries", () => ({
  tagsByPostIdQueryOptions: (id: number, viewer: string | null) => ({
    queryKey: ["tags", "post", id, viewer],
  }),
  tagsAdminQueryOptions: () => ({ queryKey: ["tags", "admin"] }),
  TAGS_KEYS: {
    postTags: (id: number) => ["tags", "post", id],
    admin: ["tags", "admin"],
  },
}));
vi.mock("@/features/media/queries", () => ({
  MEDIA_KEYS: { linked: ["media", "linked-keys"] },
}));
vi.mock("@/features/users/api/users.admin.api", () => ({
  getPostAuthorManagerFn: vi.fn(),
}));
vi.mock("@/lib/auth/auth.client", () => ({
  authClient: {
    useSession: () => ({
      data: { user: { id: "owner", role: "admin" } },
      isPending: false,
    }),
  },
}));
vi.mock("@/lib/theme-mode", () => ({ isFuwari: false }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_target, key) => () => String(key) }),
}));

const Component = Route.options.component!;

function editor() {
  if (!mocks.editorProps) throw new Error("Editor was not rendered");
  return mocks.editorProps;
}

beforeEach(() => {
  mocks.queryData.clear();
  mocks.editorProps = undefined;
  mocks.update.mockReset();
  mocks.invalidate.mockReset();
  mocks.update.mockResolvedValue({
    data: { saveToken: "saved-token" },
    error: null,
  });
  mocks.queryData.set(JSON.stringify(["posts", "detail", 42]), {
    id: 42,
    saveToken: "loaded-token",
    title: "Initial title",
    summary: "Initial summary",
    slug: "initial-slug",
    status: "draft",
    readTimeInMinutes: 1,
    contentJson: null,
    publishedAt: null,
    categoryId: null,
    skillId: null,
    pinnedAt: null,
    authorId: "owner",
    author: "Owner",
    isSynced: true,
    hasPublicCache: false,
    visibility: "public",
    password: null,
    passwordChannel: null,
    passwordHint: null,
  });
  mocks.queryData.set(
    JSON.stringify(["tags", "post", 42, JSON.stringify(["owner", "admin"])]),
    [{ id: 1 }, { id: 2 }],
  );
  mocks.queryData.set(JSON.stringify(["posts", "author-manager"]), {
    canEdit: true,
    accounts: [],
  });
});
afterEach(cleanup);

describe("Post edit route concurrency boundary", () => {
  it("passes the loaded token outside the editable payload and returns only the new token", async () => {
    render(createElement(Component));
    expect(editor().initialData.saveToken).toBe("loaded-token");
    const draft = {
      ...editor().initialData,
      title: "New local title",
      tagIds: [2, 1],
    };
    await expect(editor().onSave(draft)).resolves.toEqual({
      saveToken: "saved-token",
    });
    expect(mocks.update).toHaveBeenCalledWith({
      data: {
        id: 42,
        saveToken: "loaded-token",
        data: expect.objectContaining({
          title: "New local title",
          publishedAt: null,
        }),
      },
    });
    const payload = mocks.update.mock.calls[0]?.[0].data.data;
    expect(payload).not.toHaveProperty("saveToken");
    expect(payload).not.toHaveProperty("tagIds");
    expect(mocks.invalidate).toHaveBeenCalled();
  });

  it("sends changed taxonomy under the same loaded token", async () => {
    render(createElement(Component));
    await editor().onSave({ ...editor().initialData, tagIds: [3] });
    expect(mocks.update).toHaveBeenCalledWith({
      data: {
        id: 42,
        saveToken: "loaded-token",
        data: expect.objectContaining({ tagIds: [3] }),
      },
    });
  });

  it.each([
    "POST_SAVE_CONFLICT",
    "PERMISSION_DENIED",
  ])("preserves %s so a failed write cannot acknowledge the draft", async (reason) => {
    mocks.update.mockResolvedValue({ error: { reason } });
    render(createElement(Component));
    await expect(editor().onSave(editor().initialData)).rejects.toThrow(reason);
    expect(mocks.invalidate).not.toHaveBeenCalled();
    expect(editor().initialData.saveToken).toBe("loaded-token");
  });
});
