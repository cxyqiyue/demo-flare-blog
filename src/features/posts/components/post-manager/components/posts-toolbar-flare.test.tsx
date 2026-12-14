// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SortDirection, SortField, StatusFilter } from "../types";
import { PostsToolbar } from "./posts-toolbar";

vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
afterEach(cleanup);

function Harness() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("ALL");
  const [sortBy, setSortBy] = useState<SortField>("updatedAt");
  const [dir, setDir] = useState<SortDirection>("DESC");
  return (
    <PostsToolbar
      searchTerm={search}
      onSearchChange={setSearch}
      status={status}
      onStatusChange={setStatus}
      sortBy={sortBy}
      sortDir={dir}
      onSortUpdate={(update) => {
        if (update.sortBy) setSortBy(update.sortBy);
        if (update.dir) setDir(update.dir);
      }}
      onResetFilters={() => {
        setSearch("");
        setStatus("ALL");
        setSortBy("updatedAt");
        setDir("DESC");
      }}
    />
  );
}
function chooseLast(name: string) {
  const trigger = screen.getByRole("combobox", { name });
  fireEvent.keyDown(trigger, { key: "End" });
  const list = screen.getByRole("listbox", { name });
  expect(document.activeElement).toBe(list);
  fireEvent.keyDown(list, { key: "Enter" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  return trigger;
}

describe("Flare active post toolbar", () => {
  it("retains combined search, status and sorting through keyboard choices then clears every active filter", () => {
    render(<Harness />);
    expect(
      screen.queryByRole("button", { name: "admin_posts_clear_filters" }),
    ).toBeNull();
    const search = screen.getByRole("searchbox", {
      name: "admin_posts_search_placeholder",
    }) as HTMLInputElement;
    const longSearch = "超长文章标题".repeat(40);
    fireEvent.change(search, { target: { value: longSearch } });
    const status = chooseLast("admin_posts_filter_status");
    expect(status.textContent).toContain("admin_posts_filter_in_progress");
    const sorting = chooseLast("post_published_at");
    expect(sorting.textContent).toContain("post_published_at");
    fireEvent.click(
      screen.getByRole("button", { name: "admin_sort_descending" }),
    );
    expect(
      screen.getByRole("button", { name: "admin_sort_ascending" }),
    ).toBeDefined();
    expect(search.value).toBe(longSearch);
    fireEvent.click(
      screen.getByRole("button", { name: "admin_posts_clear_filters" }),
    );
    expect(search.value).toBe("");
    expect(status.textContent).toContain("admin_posts_filter_status");
    expect(sorting.textContent).toContain("post_last_updated");
    expect(
      screen.getByRole("button", { name: "admin_sort_descending" }),
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "admin_posts_clear_filters" }),
    ).toBeNull();
  });

  it("cancels a keyboard status choice without changing the active search or selected filter", () => {
    render(<Harness />);
    const search = screen.getByRole("searchbox", {
      name: "admin_posts_search_placeholder",
    }) as HTMLInputElement;
    fireEvent.change(search, { target: { value: "Retain this query" } });
    const trigger = screen.getByRole("combobox", {
      name: "admin_posts_filter_status",
    });
    fireEvent.keyDown(trigger, { key: "End" });
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
    expect(trigger.textContent).toContain("admin_posts_filter_status");
    expect(search.value).toBe("Retain this query");
    expect(document.activeElement).toBe(trigger);
  });
});
