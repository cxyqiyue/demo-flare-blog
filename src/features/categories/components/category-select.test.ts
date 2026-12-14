// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLocale, overwriteGetLocale } from "@/paraglide/runtime";

vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("../api", () => ({
  getCategoriesFn: vi.fn(),
  getCategoriesAdminFn: vi.fn(),
  getCategoriesManageFn: vi.fn(),
  createCategoryFn: vi.fn(),
}));

import { createCategoryFn, getCategoriesAdminFn } from "../api";
import { categoriesAdminQueryOptions } from "../queries";
import { CategorySelect } from "./category-select";

const originalGetLocale = getLocale;
const clients: QueryClient[] = [];
function mount(canCreate = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  client.setQueryData(categoriesAdminQueryOptions.queryKey, [
    { id: 1, name: "First", createdAt: new Date() },
    { id: 2, name: "Second", createdAt: new Date() },
  ]);
  const onChange = vi.fn();
  const view = render(
    createElement(
      QueryClientProvider,
      { client },
      createElement(CategorySelect, { value: 1, onChange, canCreate }),
    ),
  );
  const details = view.container.querySelector("details");
  if (details) details.open = true;
  return { ...view, client, onChange };
}

beforeEach(() => {
  vi.resetAllMocks();
  overwriteGetLocale(() => "en");
  vi.mocked(createCategoryFn).mockResolvedValue({
    id: 3,
    name: "Third",
    createdAt: new Date(),
  });
  vi.mocked(getCategoriesAdminFn).mockResolvedValue([
    { id: 1, name: "First", createdAt: new Date() },
    { id: 2, name: "Second", createdAt: new Date() },
    { id: 3, name: "Third", createdAt: new Date() },
  ]);
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  overwriteGetLocale(originalGetLocale);
});

describe("category editor selection", () => {
  it("selects one existing category or clears it without exposing creation to a read-only admin", () => {
    const { onChange, container } = mount(false);
    const list = screen.getByRole("list");
    fireEvent.click(within(list).getByRole("button", { name: "Second" }));
    expect(onChange).toHaveBeenLastCalledWith(2);
    const details = container.querySelector("details");
    expect(details?.open).toBe(false);
    if (details) details.open = true;
    fireEvent.click(
      within(list).getByRole("button", { name: "Uncategorized" }),
    );
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(
      screen.queryByRole("button", { name: "Create and select" }),
    ).toBeNull();
  });

  it("creates and selects a single category while invalidating every category projection and Post lists", async () => {
    const { onChange, client } = mount();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    fireEvent.change(
      screen.getByRole("textbox", { name: "Search categories" }),
      { target: { value: "  Third  " } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Create and select" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(3));
    expect(createCategoryFn).toHaveBeenCalledWith({ data: { name: "Third" } });
    expect(client.getQueryData(categoriesAdminQueryOptions.queryKey)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 3, name: "Third" }),
      ]),
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["categories"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["posts"] });
  });
});
