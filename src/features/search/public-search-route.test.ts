// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { type ComponentType, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  SearchPageProps,
  SearchResultItem,
} from "@/features/theme/contract/pages/search";

const probe = vi.hoisted(() => ({
  q: "old" as string | undefined,
  navigate: vi.fn(),
  meta: vi.fn(),
  search: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({
    options,
    fullPath: "/search",
    useSearch: () => ({ q: probe.q }),
  }),
  useNavigate: () => probe.navigate,
}));
vi.mock("@/features/search/api/search.api", () => ({
  getIndexVersionFn: probe.meta,
}));
vi.mock("@/lib/api-client", () => ({
  apiClient: { search: { $get: probe.search } },
}));
vi.mock("@/paraglide/messages", () => ({
  m: { search_title: () => "Search" },
}));
vi.mock("@theme", () => ({
  default: {
    SearchPage: (props: SearchPageProps) =>
      createElement(
        "div",
        null,
        createElement("input", {
          "aria-label": "Query",
          value: props.query,
          onChange: (event: { target: { value: string } }) =>
            props.onQueryChange(event.target.value),
        }),
        props.isSearching
          ? createElement("p", { role: "status" }, "Loading")
          : null,
        props.isError
          ? createElement("button", { onClick: props.onRetry }, "Retry")
          : null,
        !props.isSearching &&
          !props.isError &&
          props.query.trim() &&
          props.results.length === 0
          ? createElement("p", null, "Empty")
          : null,
        ...props.results.map((item) =>
          createElement("p", { key: item.post.id }, item.post.title),
        ),
      ),
  },
}));

import { Route } from "@/routes/_public/search";

const SearchRoute = Route.options.component as ComponentType;
const clients: QueryClient[] = [];
function mount(withMeta = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  clients.push(client);
  if (withMeta) client.setQueryData(["search", "meta"], { version: "v1" });
  const element = () =>
    createElement(QueryClientProvider, { client }, createElement(SearchRoute));
  const view = render(element());
  return {
    ...view,
    history: (q: string | undefined) => {
      probe.q = q;
      view.rerender(element());
    },
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function response(items: SearchResultItem[] = []) {
  return { ok: true, json: async () => items };
}
function item(title: string): SearchResultItem {
  return {
    post: { id: title, slug: title, title, summary: null, tags: [] },
    score: 1,
    matches: { title: null, summary: null, contentSnippet: null },
  };
}
const tick = (ms = 1) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
beforeEach(() => {
  vi.useFakeTimers();
  probe.q = "old";
  probe.navigate.mockReset();
  probe.meta.mockReset().mockResolvedValue({ version: "v1" });
  probe.search.mockReset().mockResolvedValue(response());
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.useRealTimers();
});

describe("public search URL and request lifecycle", () => {
  it("waits for metadata before declaring an empty result and propagates its signal", async () => {
    const pending = deferred<{ version: string }>();
    probe.meta.mockReturnValue(pending.promise);
    const view = mount(false);
    expect(screen.getByRole("status").textContent).toBe("Loading");
    expect(screen.queryByText("Empty")).toBeNull();
    expect(probe.search).not.toHaveBeenCalled();
    const signal = probe.meta.mock.calls[0][0].signal as AbortSignal;
    expect(signal.aborted).toBe(false);
    await act(async () => {
      pending.resolve({ version: "v1" });
    });
    await tick();
    expect(screen.getByText("Empty")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    view.unmount();
  });

  it("retries a metadata error before fetching results", async () => {
    probe.meta
      .mockRejectedValueOnce(new Error("metadata unavailable"))
      .mockResolvedValue({ version: "v2" });
    probe.search.mockResolvedValue(response([item("Recovered")]));
    mount(false);
    await tick();
    expect(screen.queryByText("Empty")).toBeNull();
    expect(probe.search).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await tick();
    expect(screen.getByText("Recovered")).toBeTruthy();
    expect(probe.meta).toHaveBeenCalledTimes(2);
    expect(probe.search.mock.calls[0][0]).toEqual({
      query: { q: "old", v: "public-v2:v2" },
    });
  });

  it("distinguishes a result failure from empty and retries the current query", async () => {
    probe.search
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValue(response([item("Recovered")]));
    mount();
    await tick();
    expect(screen.queryByText("Empty")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await tick();
    expect(screen.getByText("Recovered")).toBeTruthy();
    expect(probe.search).toHaveBeenCalledTimes(2);
    expect(probe.meta).not.toHaveBeenCalled();
  });

  it("cancels pending typing on history changes and never displays a late old response", async () => {
    const old = deferred<ReturnType<typeof response>>();
    const current = deferred<ReturnType<typeof response>>();
    probe.search
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    const view = mount();
    const oldSignal = probe.search.mock.calls[0][1].init.signal as AbortSignal;
    expect(probe.search.mock.calls[0][1].init.cache).toBe("no-store");
    fireEvent.change(screen.getByLabelText("Query"), {
      target: { value: "local draft" },
    });
    await tick(200);
    view.history("history");
    expect((screen.getByLabelText("Query") as HTMLInputElement).value).toBe(
      "history",
    );
    await tick(1000);
    expect(probe.navigate).not.toHaveBeenCalled();
    expect(oldSignal.aborted).toBe(true);
    await act(async () => {
      current.resolve(response([item("Current result")]));
    });
    await tick();
    await act(async () => {
      old.resolve(response([item("Outdated result")]));
    });
    await tick();
    expect(screen.getByText("Current result")).toBeTruthy();
    expect(screen.queryByText("Outdated result")).toBeNull();
  });

  it("hides previous results while debouncing and commits only the latest local edit", async () => {
    probe.search.mockResolvedValue(response([item("Old result")]));
    mount();
    await tick();
    expect(screen.getByText("Old result")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Query"), {
      target: { value: "n" },
    });
    expect(screen.queryByText("Old result")).toBeNull();
    await tick(200);
    fireEvent.change(screen.getByLabelText("Query"), {
      target: { value: "new" },
    });
    await tick(499);
    expect(probe.navigate).not.toHaveBeenCalled();
    await tick();
    expect(probe.navigate).toHaveBeenCalledExactlyOnceWith({
      search: { q: "new" },
      replace: true,
    });
    expect(probe.search).toHaveBeenCalledOnce();
  });

  it("cancels the debounce and in-flight request on unmount", async () => {
    probe.search.mockReturnValue(new Promise(() => {}));
    const view = mount();
    const signal = probe.search.mock.calls[0][1].init.signal as AbortSignal;
    fireEvent.change(screen.getByLabelText("Query"), {
      target: { value: "uncommitted" },
    });
    view.unmount();
    await tick(1000);
    expect(probe.navigate).not.toHaveBeenCalled();
    expect(signal.aborted).toBe(true);
  });

  it("does not search or show loading for a blank query", async () => {
    probe.q = "  ";
    probe.meta.mockReturnValue(new Promise(() => {}));
    const view = mount(false);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText("Empty")).toBeNull();
    expect(probe.search).not.toHaveBeenCalled();
    const signal = probe.meta.mock.calls[0][0].signal as AbortSignal;
    view.unmount();
    expect(signal.aborted).toBe(true);
  });
});
