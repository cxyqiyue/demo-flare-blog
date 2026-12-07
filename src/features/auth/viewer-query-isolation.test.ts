// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { type ComponentType, createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({
  user: null as null | { id: string; role: string; email: string },
  pending: false,
  navigation: vi.fn(),
  adminNavigation: vi.fn(),
  mine: vi.fn(),
  submit: vi.fn(),
  media: vi.fn(),
  tags: vi.fn(),
  session: vi.fn(),
  update: vi.fn(),
  editor: undefined as undefined | { initialData: { tagIds: number[] } },
}));
vi.mock("@/lib/auth/auth.client", () => ({
  authClient: {
    useSession: () => ({
      data: probe.user ? { user: probe.user } : null,
      isPending: probe.pending,
    }),
  },
}));
vi.mock("@/features/auth/api/auth.api", () => ({
  getSessionFn: probe.session,
  getIsEmailConfiguredFn: vi.fn(),
}));
vi.mock("@/features/navigation/api/navigation.user.api", () => ({
  getNavigationPublicDataFn: probe.navigation,
}));
vi.mock("@/features/navigation/api/navigation.admin.api", () => ({
  getAdminNavigationDataFn: probe.adminNavigation,
}));
vi.mock("@/features/friend-links/api/friend-links.user.api", () => ({
  getMyFriendLinksFn: probe.mine,
  submitFriendLinkFn: probe.submit,
  getApprovedFriendLinksFn: vi.fn(),
  getFriendLinksConfigFn: vi.fn(),
}));
vi.mock("@/features/friend-links/api/friend-links.admin.api", () => ({
  getAllFriendLinksFn: vi.fn(),
  approveFriendLinkFn: vi.fn(),
  createFriendLinkFn: vi.fn(),
  deleteFriendLinkFn: vi.fn(),
  rejectFriendLinkFn: vi.fn(),
  updateFriendLinkFn: vi.fn(),
}));
vi.mock("@/features/friend-links/hooks/use-friend-link-submit-form", () => ({
  useFriendLinkSubmitForm: () => ({}),
}));
vi.mock("@/features/media/api/media.api", () => ({
  getMediaFn: probe.media,
  getMediaDirectoryFn: vi.fn(),
  getLinkedMediaKeysFn: vi.fn(),
  getTotalMediaSizeFn: vi.fn(),
}));
vi.mock("@/features/tags/api/tags.api", () => ({
  getTagsByPostIdFn: probe.tags,
  getTagsAdminFn: vi.fn(async () => []),
  getTagsFn: vi.fn(),
  getTagsWithCountAdminFn: vi.fn(),
}));
vi.mock("@/features/posts/api/posts.admin.api", () => ({
  updatePostFn: probe.update,
}));
vi.mock("@/features/posts/queries", () => ({
  postByIdQuery: (id: number) => ({
    queryKey: ["posts", "detail", id],
    queryFn: async () => ({ id, title: "Post", status: "draft" }),
  }),
  POSTS_KEYS: {
    detail: (id: number) => ["posts", "detail", id],
    lists: ["posts", "list"],
    adminLists: ["posts", "admin-list"],
    counts: ["posts", "count"],
  },
}));
vi.mock("@/features/posts/components/post-editor", () => ({
  PostEditor: (props: typeof probe.editor) => {
    probe.editor = props;
    return null;
  },
}));
vi.mock("@/features/posts/components/post-editor/post-editor-skeleton", () => ({
  PostEditorSkeleton: () => null,
}));
vi.mock("@/features/users/api/users.admin.api", () => ({
  getPostAuthorManagerFn: vi.fn(async () => ({ canEdit: false, accounts: [] })),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({
    options,
    useParams: () => ({ id: "42" }),
  }),
}));
vi.mock("@theme", () => ({
  default: {
    NavigationPage: (props: unknown) =>
      createElement(
        "pre",
        { "data-testid": "navigation" },
        JSON.stringify(props),
      ),
    NavigationPageSkeleton: () =>
      createElement("span", null, "loading navigation"),
    SubmitFriendLinkPage: ({ myLinks }: { myLinks: unknown }) =>
      createElement("pre", { "data-testid": "mine" }, JSON.stringify(myLinks)),
  },
}));
vi.mock("@/hooks/use-debounce", () => ({
  useDebounce: (value: string) => value,
}));
vi.mock("@/lib/api-client", () => ({ apiClient: {} }));
vi.mock("@/lib/utils", () => ({ isSSR: true }));
vi.mock("@/lib/theme-mode", () => ({ isFuwari: false }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { useFriendLinks } from "@/features/friend-links/hooks/use-friend-links";
import {
  FRIEND_LINKS_KEYS,
  myFriendLinksQuery,
} from "@/features/friend-links/queries";
import { useMediaPicker } from "@/features/media/components/media-library/hooks/use-media-picker";
import {
  MEDIA_KEYS,
  mediaInfiniteQueryOptions,
} from "@/features/media/queries";
import {
  navigationAdminDataQuery,
  navigationPublicDataQuery,
} from "@/features/navigation/queries";
import { TAGS_KEYS, tagsByPostIdQueryOptions } from "@/features/tags/queries";
import { Route as NavigationRoute } from "@/routes/_public/navigation";
import { Route as FriendRoute } from "@/routes/_user/submit-friend-link";
import { Route as EditRoute } from "@/routes/admin/posts/edit.$id";
import {
  clearSessionQueries,
  sessionQueryIdentity,
} from "./session-query-cache";

const author = { id: "author", role: "admin", email: "author@example.com" };
const other = { id: "other", role: "admin", email: "other@example.com" };
const viewerA = sessionQueryIdentity(author);
const viewerB = sessionQueryIdentity(other);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function client() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
}
const clients: QueryClient[] = [];
function wrapper(queryClient: QueryClient) {
  clients.push(queryClient);
  return ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
}
function navigation(label: string) {
  return {
    engines: [{ name: label }],
    folders: [],
    bookmarks: [{ title: label }],
  };
}
function image(label: string) {
  return {
    key: label,
    url: "/images/" + label,
    fileName: label,
    mimeType: "image/png",
    sizeInBytes: 1,
    width: 1,
    height: 1,
    createdAt: null,
  };
}
interface LoaderInput {
  context: { queryClient: QueryClient; session?: { user: typeof author } };
  params: { id: string };
}
function routeOptions(route: unknown) {
  return (
    route as {
      options: {
        component: ComponentType;
        loader: (input: LoaderInput) => Promise<unknown>;
      };
    }
  ).options;
}
beforeEach(() => {
  vi.clearAllMocks();
  probe.user = author;
  probe.pending = false;
  probe.editor = undefined;
  probe.session.mockImplementation(async () =>
    probe.user ? { user: { ...probe.user, isSuperAdmin: false } } : null,
  );
  probe.navigation.mockImplementation(async () =>
    navigation("public-" + (probe.user?.id ?? "anonymous")),
  );
  probe.adminNavigation.mockImplementation(async () =>
    navigation("private-" + probe.user?.id),
  );
  probe.mine.mockImplementation(async () => [
    { siteName: "application-" + probe.user?.id },
  ]);
  probe.media.mockImplementation(async () => ({
    items: [image("image-" + probe.user?.id)],
    nextCursor: null,
  }));
  probe.tags.mockImplementation(async () =>
    probe.user?.id === "author" ? [{ id: 7, name: "author-tag" }] : [],
  );
  probe.update.mockResolvedValue({
    data: { saveToken: "new-token" },
    error: null,
  });
});
afterEach(() => {
  cleanup();
  for (const entry of clients.splice(0)) entry.clear();
});

describe("viewer-scoped real cache factories and consumers", () => {
  it("partitions all four query families by user and role without sending a viewer credential", async () => {
    const roleChange = sessionQueryIdentity({ ...author, role: "user" });
    const factories = [
      (viewer: string | null) => navigationPublicDataQuery(viewer).queryKey,
      (viewer: string | null) => navigationAdminDataQuery(viewer).queryKey,
      (viewer: string | null) => myFriendLinksQuery(viewer).queryKey,
      (viewer: string | null) => mediaInfiniteQueryOptions(viewer).queryKey,
      (viewer: string | null) => tagsByPostIdQueryOptions(42, viewer).queryKey,
    ];
    for (const key of factories)
      expect(
        new Set(
          [viewerA, viewerB, null, roleChange].map((viewer) =>
            JSON.stringify(key(viewer)),
          ),
        ).size,
      ).toBe(4);
    const queryClient = client();
    clients.push(queryClient);
    await queryClient.fetchQuery(tagsByPostIdQueryOptions(42, viewerA));
    expect(probe.tags).toHaveBeenCalledWith({
      data: { postId: 42 },
      signal: expect.any(AbortSignal),
    });
  });

  it("the navigation loader refreshes session identity before choosing its prefetched key", async () => {
    const queryClient = client();
    clients.push(queryClient);
    for (const user of [author, other, null]) {
      probe.user = user;
      await routeOptions(NavigationRoute).loader({
        context: { queryClient },
        params: { id: "42" },
      });
      expect(
        queryClient.getQueryData(
          navigationPublicDataQuery(sessionQueryIdentity(user)).queryKey,
        ),
      ).toEqual(navigation("public-" + (user?.id ?? "anonymous")));
    }
    expect(probe.navigation).toHaveBeenCalledTimes(3);
    expect(probe.session).toHaveBeenCalledTimes(3);
  });

  it("the navigation page stops showing private A data as soon as B or anonymous is observed", async () => {
    const queryClient = client();
    const Component = routeOptions(NavigationRoute).component;
    const view = render(createElement(Component), {
      wrapper: wrapper(queryClient),
    });
    await waitFor(() =>
      expect(screen.getByTestId("navigation").textContent).toContain(
        "private-author",
      ),
    );
    const response = deferred<ReturnType<typeof navigation>>();
    probe.adminNavigation.mockReturnValueOnce(response.promise);
    probe.user = other;
    view.rerender(createElement(Component));
    expect(view.container.textContent).not.toContain("private-author");
    await act(async () => response.resolve(navigation("private-other")));
    await waitFor(() =>
      expect(screen.getByTestId("navigation").textContent).toContain(
        "private-other",
      ),
    );
    probe.user = null;
    view.rerender(createElement(Component));
    expect(view.container.textContent).not.toContain("private-other");
    await waitFor(() =>
      expect(screen.getByTestId("navigation").textContent).toContain(
        "public-anonymous",
      ),
    );
    expect(screen.getByTestId("navigation").textContent).toContain(
      '"showBookmarks":false',
    );
  });

  it("the real personal friend-link route never renders a previous viewer's applications", async () => {
    const queryClient = client();
    const Component = routeOptions(FriendRoute).component;
    const view = render(createElement(Component), {
      wrapper: wrapper(queryClient),
    });
    await waitFor(() =>
      expect(screen.getByTestId("mine").textContent).toContain(
        "application-author",
      ),
    );
    const response = deferred<Array<{ siteName: string }>>();
    probe.mine.mockReturnValueOnce(response.promise);
    probe.user = other;
    view.rerender(createElement(Component));
    expect(screen.getByTestId("mine").textContent).not.toContain(
      "application-author",
    );
    await act(async () =>
      response.resolve([{ siteName: "application-other" }]),
    );
    await waitFor(() =>
      expect(screen.getByTestId("mine").textContent).toContain(
        "application-other",
      ),
    );
    probe.user = null;
    view.rerender(createElement(Component));
    expect(screen.queryByTestId("mine")).toBeNull();
    expect(probe.mine).toHaveBeenCalledTimes(2);
  });

  it("captures the submitting identity so a late friend-link success precisely invalidates only A", async () => {
    const queryClient = client();
    for (const viewer of [viewerA, viewerB])
      queryClient.setQueryData(FRIEND_LINKS_KEYS.mineForViewer(viewer), []);
    queryClient.setQueryData(FRIEND_LINKS_KEYS.approved, []);
    queryClient.setQueryData(FRIEND_LINKS_KEYS.config, {});
    const response = deferred<{ error: null }>();
    probe.submit.mockReturnValue(response.promise);
    const hook = renderHook(({ viewer }) => useFriendLinks(viewer), {
      initialProps: { viewer: viewerA },
      wrapper: wrapper(queryClient),
    });
    let pending!: Promise<unknown>;
    act(() => {
      pending = hook.result.current.submit({
        data: {
          siteName: "site",
          siteUrl: "https://example.com",
          contactEmail: "a@example.com",
        },
      });
    });
    await waitFor(() => expect(probe.submit).toHaveBeenCalledOnce());
    hook.rerender({ viewer: viewerB });
    await act(async () => {
      response.resolve({ error: null });
      await pending;
    });
    expect(
      queryClient.getQueryState(FRIEND_LINKS_KEYS.mineForViewer(viewerA))
        ?.isInvalidated,
    ).toBe(true);
    for (const key of [
      FRIEND_LINKS_KEYS.mineForViewer(viewerB),
      FRIEND_LINKS_KEYS.approved,
      FRIEND_LINKS_KEYS.config,
    ])
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false);
  });

  it("the real media picker hides old metadata during switch and does not query while closed or anonymous", async () => {
    const queryClient = client();
    const hook = renderHook(({ enabled }) => useMediaPicker({ enabled }), {
      initialProps: { enabled: false },
      wrapper: wrapper(queryClient),
    });
    act(() => hook.result.current.loadMore());
    expect(probe.media).not.toHaveBeenCalled();
    hook.rerender({ enabled: true });
    await waitFor(() =>
      expect(hook.result.current.mediaItems[0]?.fileName).toBe("image-author"),
    );
    const response = deferred<{
      items: ReturnType<typeof image>[];
      nextCursor: null;
    }>();
    probe.media.mockReturnValueOnce(response.promise);
    probe.user = other;
    hook.rerender({ enabled: true });
    expect(hook.result.current.mediaItems).toEqual([]);
    await act(async () =>
      response.resolve({ items: [image("image-other")], nextCursor: null }),
    );
    await waitFor(() =>
      expect(hook.result.current.mediaItems[0]?.fileName).toBe("image-other"),
    );
    probe.user = null;
    hook.rerender({ enabled: true });
    expect(hook.result.current.mediaItems).toEqual([]);
    act(() => hook.result.current.loadMore());
    expect(probe.media).toHaveBeenCalledTimes(2);
  });

  it("separates nonauthor negative tags from author tags in the real edit loader and component", async () => {
    const queryClient = client();
    for (const user of [other, author]) {
      probe.user = user;
      await routeOptions(EditRoute).loader({
        context: { queryClient, session: { user } },
        params: { id: "42" },
      });
    }
    const Component = routeOptions(EditRoute).component;
    const view = render(createElement(Component), {
      wrapper: wrapper(queryClient),
    });
    await waitFor(() => expect(probe.editor?.initialData.tagIds).toEqual([7]));
    probe.user = other;
    view.rerender(createElement(Component));
    await waitFor(() => expect(probe.editor?.initialData.tagIds).toEqual([]));
    expect(
      queryClient.getQueryData(TAGS_KEYS.postTagsForViewer(42, viewerA)),
    ).toEqual([{ id: 7, name: "author-tag" }]);
    expect(
      queryClient.getQueryData(TAGS_KEYS.postTagsForViewer(42, viewerB)),
    ).toEqual([]);
    expect(probe.tags).toHaveBeenCalledTimes(2);
  });

  it("cancels real factory requests before removing identity data so late A results cannot restore it", async () => {
    const queryClient = client();
    clients.push(queryClient);
    const navigationResponse = deferred<ReturnType<typeof navigation>>();
    const mineResponse = deferred<unknown[]>();
    const tagsResponse = deferred<unknown[]>();
    const mediaResponse = deferred<{
      items: ReturnType<typeof image>[];
      nextCursor: null;
    }>();
    probe.navigation.mockReturnValueOnce(navigationResponse.promise);
    probe.mine.mockReturnValueOnce(mineResponse.promise);
    probe.tags.mockReturnValueOnce(tagsResponse.promise);
    probe.media.mockReturnValueOnce(mediaResponse.promise);
    const requests = [
      queryClient.fetchQuery(navigationPublicDataQuery(viewerA)),
      queryClient.fetchQuery(myFriendLinksQuery(viewerA)),
      queryClient.fetchQuery(tagsByPostIdQueryOptions(42, viewerA)),
      queryClient.fetchInfiniteQuery(mediaInfiniteQueryOptions(viewerA)),
    ].map((request) => request.catch(() => undefined));
    await clearSessionQueries(queryClient);
    navigationResponse.resolve(navigation("late-private"));
    mineResponse.resolve(["late application"]);
    tagsResponse.resolve(["late tag"]);
    mediaResponse.resolve({ items: [image("late-image")], nextCursor: null });
    await Promise.all(requests);
    for (const key of [
      navigationPublicDataQuery(viewerA).queryKey,
      myFriendLinksQuery(viewerA).queryKey,
      tagsByPostIdQueryOptions(42, viewerA).queryKey,
      MEDIA_KEYS.listForViewer(viewerA),
    ])
      expect(queryClient.getQueryData(key)).toBeUndefined();
  });

  it("keeps per-post tag invalidation precise across all viewer variants", async () => {
    const queryClient = client();
    clients.push(queryClient);
    const affected = [
      TAGS_KEYS.postTagsForViewer(42, viewerA),
      TAGS_KEYS.postTagsForViewer(42, viewerB),
    ];
    const retained = [
      TAGS_KEYS.postTagsForViewer(43, viewerA),
      TAGS_KEYS.public,
    ];
    for (const key of [...affected, ...retained])
      queryClient.setQueryData(key, []);
    await queryClient.invalidateQueries({ queryKey: TAGS_KEYS.postTags(42) });
    for (const key of affected)
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    for (const key of retained)
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false);
  });
});
