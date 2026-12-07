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
import { createElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tag } from "@/lib/db/schema";

const probe = vi.hoisted(() => ({
  create: vi.fn(),
  list: vi.fn(),
  error: vi.fn(),
  changed: vi.fn(),
  user: { id: "owner", role: "admin" },
  sessionId: "session-a",
  pending: false,
  theme: "flare",
}));
vi.mock("@/lib/auth/auth.client", () => ({
  authClient: {
    useSession: () => ({
      data: { user: probe.user, session: { id: probe.sessionId } },
      isPending: probe.pending,
    }),
  },
}));
vi.mock("@/features/tags/api/tags.api", () => ({
  createTagFn: probe.create,
  getTagsAdminFn: probe.list,
  getTagsByPostIdFn: vi.fn(),
  getTagsFn: vi.fn(),
  getTagsWithCountAdminFn: vi.fn(),
}));
vi.mock("@/lib/api-client", () => ({ apiClient: {} }));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return probe.theme === "flare";
  },
  get isFuwari() {
    return probe.theme === "fuwari";
  },
}));
vi.mock("sonner", () => ({ toast: { error: probe.error } }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import {
  clearSessionQueries,
  sessionQueryIdentity,
} from "@/features/auth/session-query-cache";
import { TAGS_KEYS } from "@/features/tags/queries";
import { TagSelector } from "./tag-selector";

const tag = (id: number, name: string): Tag => ({
  id,
  name,
  createdAt: new Date(0),
});
const initialTags = [tag(1, "Alpha"), tag(2, "Beta")];
type CreateResult =
  | { data: Tag; error: null }
  | { data: null; error: { reason: string } };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const clients: QueryClient[] = [];
function queryKey() {
  return [
    ...TAGS_KEYS.adminList({}),
    "viewer",
    JSON.stringify([sessionQueryIdentity(probe.user), probe.sessionId]),
  ] as const;
}
function Caller({
  editor = 1,
  disabled = false,
}: {
  editor?: number;
  disabled?: boolean;
}) {
  const [value, setValue] = useState([1]);
  return createElement(
    "div",
    null,
    createElement(TagSelector, {
      value,
      editorSessionKey: editor,
      disabled,
      onChange: (next) => {
        probe.changed(next);
        setValue(next);
      },
    }),
    createElement(
      "output",
      { "data-testid": "selection" },
      JSON.stringify(value),
    ),
  );
}
function mount() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
  clients.push(client);
  client.setQueryData(queryKey(), initialTags);
  const ui = (editor = 1, disabled = false) =>
    createElement(
      QueryClientProvider,
      { client },
      createElement(Caller, { editor, disabled }),
    );
  return { client, ui, ...render(ui()) };
}
function input() {
  return screen.getByLabelText<HTMLInputElement>(
    "tag_selector_search_placeholder",
  );
}
function enter(name: string) {
  fireEvent.change(input(), { target: { value: name } });
  fireEvent.keyDown(input(), { key: "Enter" });
}
function selection() {
  return JSON.parse(
    screen.getByTestId("selection").textContent ?? "[]",
  ) as number[];
}
beforeEach(() => {
  vi.clearAllMocks();
  probe.user = { id: "owner", role: "admin" };
  probe.sessionId = "session-a";
  probe.pending = false;
  probe.theme = "flare";
  probe.list.mockResolvedValue(initialTags);
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

describe("tag creation receipts with the real QueryClient", () => {
  it.each([
    "default",
    "flare",
    "fuwari",
  ])("merges a real ID into current pending edits in %s", async (theme) => {
    probe.theme = theme;
    const pending = deferred<CreateResult>();
    probe.create.mockReturnValueOnce(pending.promise);
    const { client } = mount();
    enter("New tag");
    await waitFor(() => expect(probe.create).toHaveBeenCalledOnce());
    expect(selection()).toEqual([1]);
    expect(client.getQueryData(queryKey())).toEqual(initialTags);
    fireEvent.keyDown(input(), { key: "Backspace" });
    enter("Beta");
    expect(selection()).toEqual([2]);
    fireEvent.change(input(), { target: { value: "Next draft" } });
    await act(async () =>
      pending.resolve({ data: tag(3, "New tag"), error: null }),
    );
    expect(selection()).toEqual([2, 3]);
    expect(input().value).toBe("Next draft");
    expect(
      (client.getQueryData<Tag[]>(queryKey()) ?? []).map((item) => item.id),
    ).toEqual([1, 2, 3]);
    expect(
      probe.changed.mock.calls.every(([ids]) =>
        ids.every((id: number) => id > 0),
      ),
    ).toBe(true);
  });

  it.each([
    "business",
    "transport",
  ])("keeps newer selection and concurrent cache changes after %s failure", async (failure) => {
    const pending = deferred<CreateResult>();
    probe.create
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ data: tag(5, "Retry after failure"), error: null });
    const { client } = mount();
    enter("Failed");
    await waitFor(() => expect(probe.create).toHaveBeenCalledOnce());
    fireEvent.keyDown(input(), { key: "Backspace" });
    enter("Beta");
    const updated = [...initialTags, tag(9, "External")];
    act(() => client.setQueryData(queryKey(), updated));
    await act(async () => {
      if (failure === "business")
        pending.resolve({
          data: null,
          error: { reason: "TAG_NAME_ALREADY_EXISTS" },
        });
      else pending.reject(new Error("temporary transport failure"));
    });
    expect(selection()).toEqual([2]);
    expect(client.getQueryData(queryKey())).toEqual(updated);
    expect(probe.error).toHaveBeenCalledOnce();
    enter("Retry after failure");
    await waitFor(() => expect(probe.create).toHaveBeenCalledTimes(2));
  });

  it.each([
    "default",
    "flare",
    "fuwari",
  ])("serializes both Enter and create-button submission in %s", async (theme) => {
    probe.theme = theme;
    const first = deferred<CreateResult>();
    const second = deferred<CreateResult>();
    probe.create
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    mount();
    enter("First");
    fireEvent.change(input(), { target: { value: "Second" } });
    fireEvent.keyDown(input(), { key: "Enter" });
    fireEvent.click(
      screen.getByRole("button", { name: "tag_selector_create_action" }),
    );
    await waitFor(() => expect(probe.create).toHaveBeenCalledOnce());
    await act(async () =>
      first.resolve({ data: tag(3, "First"), error: null }),
    );
    expect(selection()).toEqual([1, 3]);
    fireEvent.click(
      screen.getByRole("button", { name: "tag_selector_create_action" }),
    );
    await waitFor(() => expect(probe.create).toHaveBeenCalledTimes(2));
    await act(async () =>
      second.resolve({ data: tag(4, "Second"), error: null }),
    );
    expect(selection()).toEqual([1, 3, 4]);
  });

  it.each([
    "unmount",
    "editor",
    "viewer",
    "role",
    "session",
    "pending",
    "disabled",
    "cache-clear",
  ])("ignores late creation after %s", async (change) => {
    const pending = deferred<CreateResult>();
    probe.create.mockReturnValueOnce(pending.promise);
    const view = mount();
    const originalKey = queryKey();
    enter("Old response");
    await waitFor(() => expect(probe.create).toHaveBeenCalledOnce());
    if (change === "unmount") view.unmount();
    if (change === "editor") view.rerender(view.ui(2));
    if (change === "viewer") {
      probe.user = { id: "other", role: "admin" };
      view.rerender(view.ui());
    }
    if (change === "role") {
      probe.user = { id: "owner", role: "user" };
      view.rerender(view.ui());
    }
    if (change === "session") {
      probe.sessionId = "session-b";
      view.rerender(view.ui());
    }
    if (change === "pending") {
      probe.pending = true;
      view.rerender(view.ui());
    }
    if (change === "disabled") view.rerender(view.ui(1, true));
    if (change === "cache-clear") {
      const oldQuery = view.client
        .getQueryCache()
        .find({ queryKey: originalKey, exact: true });
      probe.list.mockResolvedValue([tag(9, "Fresh list")]);
      await act(async () => {
        await clearSessionQueries(view.client);
        // An active observer may legitimately recreate its query. Prove that
        // a late mutation cannot contaminate that replacement with its old tag.
        await view.client.fetchQuery({
          queryKey: originalKey,
          queryFn: probe.list,
          staleTime: Infinity,
        });
      });
      expect(
        view.client
          .getQueryCache()
          .find({ queryKey: originalKey, exact: true }),
      ).not.toBe(oldQuery);
    }
    await act(async () =>
      pending.resolve({ data: tag(3, "Old response"), error: null }),
    );
    expect(probe.changed).not.toHaveBeenCalled();
    expect(probe.error).not.toHaveBeenCalled();
    for (const [, data] of view.client.getQueriesData<Tag[]>({
      queryKey: TAGS_KEYS.admin,
    })) {
      expect(data?.some((item) => item.id === 3) ?? false).toBe(false);
    }
    if (change === "cache-clear")
      expect(view.client.getQueryData(originalKey)).toEqual([
        tag(9, "Fresh list"),
      ]);
  });

  it("does not let an old failure release the current editor's creation lock or remove its tag", async () => {
    const old = deferred<CreateResult>();
    const current = deferred<CreateResult>();
    probe.create
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    const view = mount();
    enter("Old target");
    await waitFor(() => expect(probe.create).toHaveBeenCalledOnce());
    view.rerender(view.ui(2));
    enter("Current target");
    await waitFor(() => expect(probe.create).toHaveBeenCalledTimes(2));
    await act(async () => old.reject(new Error("old failure")));
    enter("Must remain locked");
    await act(async () => {
      await Promise.resolve();
    });
    expect(probe.create).toHaveBeenCalledTimes(2);
    await act(async () =>
      current.resolve({ data: tag(4, "Current target"), error: null }),
    );
    expect(selection()).toEqual([1, 4]);
    expect(probe.error).not.toHaveBeenCalled();
    expect(
      (view.client.getQueryData<Tag[]>(queryKey()) ?? []).some(
        (item) => item.id === 4,
      ),
    ).toBe(true);
  });
});
