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
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLocale, overwriteGetLocale } from "@/paraglide/runtime";
import { CATEGORY_DUPLICATE_NAME } from "../category-errors";

const theme = vi.hoisted(() => ({ isFuwari: false, isFlare: true }));
vi.mock("@/lib/theme-mode", () => theme);
vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../api", () => ({
  getCategoriesFn: vi.fn(),
  getCategoriesAdminFn: vi.fn(),
  getCategoriesManageFn: vi.fn(),
  createCategoryFn: vi.fn(),
  deleteCategoryFn: vi.fn(),
  updateCategoryFn: vi.fn(),
}));

import {
  createCategoryFn,
  deleteCategoryFn,
  getCategoriesManageFn,
  updateCategoryFn,
} from "../api";
import { categoriesManageQueryOptions } from "../queries";
import { CategoryManager } from "./category-manager";

const originalGetLocale = getLocale;
const clients: QueryClient[] = [];
const categories = [
  { id: 1, name: "Zulu", postCount: 2 },
  { id: 2, name: "Alpha", postCount: 0 },
  { id: 3, name: "Beta", postCount: 5 },
];

function mount({ canManage = true, data = categories, pending = false } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  if (!pending)
    client.setQueryData(categoriesManageQueryOptions.queryKey, data);
  const view = render(
    createElement(
      QueryClientProvider,
      { client },
      createElement(CategoryManager, { canManage }),
    ),
  );
  return { ...view, client };
}

function names() {
  return within(screen.getByRole("list", { name: "Categories" }))
    .getAllByRole("heading", { level: 2 })
    .map((node) => node.textContent);
}

beforeEach(() => {
  vi.resetAllMocks();
  theme.isFlare = true;
  theme.isFuwari = false;
  overwriteGetLocale(() => "en");
  vi.mocked(getCategoriesManageFn).mockResolvedValue(categories);
  vi.mocked(createCategoryFn).mockResolvedValue({
    id: 4,
    name: "New",
    createdAt: new Date(),
  });
  vi.mocked(updateCategoryFn).mockResolvedValue({ success: true });
  vi.mocked(deleteCategoryFn).mockResolvedValue({ success: true });
});

afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  overwriteGetLocale(originalGetLocale);
});

describe("category management interactions", () => {
  it("shows unused categories and counts with shared Flare framing, hiding every write action for read-only admins", () => {
    const { container } = mount({ canManage: false });
    expect(names()).toEqual(["Alpha", "Beta", "Zulu"]);
    const unused = screen.getByRole("heading", { name: "Alpha" }).closest("li");
    expect(unused?.textContent).toContain("Current assignments: 0");
    expect(screen.queryByRole("button", { name: "Add Category" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(container.querySelector(".flare-admin-page-header")).not.toBeNull();
    expect(container.querySelector(".flare-admin-tools")).not.toBeNull();
    expect(container.querySelector(".flare-admin-panel")).not.toBeNull();
  });

  it("searches case-insensitively, clears no-match search, and toggles name/count ordering", () => {
    mount();
    const search = screen.getByRole("searchbox", { name: "Search categories" });
    fireEvent.change(search, { target: { value: "  ZUL  " } });
    expect(names()).toEqual(["Zulu"]);
    fireEvent.change(search, { target: { value: "missing" } });
    expect(screen.getByText("No categories match your search.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear Search" }));
    expect((search as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: /^Posts/ }));
    expect(names()).toEqual(["Beta", "Zulu", "Alpha"]);
    fireEvent.click(screen.getByRole("button", { name: /^Posts/ }));
    expect(names()).toEqual(["Alpha", "Zulu", "Beta"]);
    fireEvent.click(screen.getByRole("button", { name: /^Category name/ }));
    expect(names()).toEqual(["Alpha", "Beta", "Zulu"]);
  });

  it("submits a trimmed create, locks pending actions and invalidates manager/editor/public categories plus Posts", async () => {
    let complete:
      | ((value: Awaited<ReturnType<typeof createCategoryFn>>) => void)
      | undefined;
    vi.mocked(createCategoryFn).mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const { client } = mount();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    fireEvent.click(screen.getByRole("button", { name: "Add Category" }));
    const form = screen.getByRole("form", { name: "Add Category" });
    fireEvent.change(within(form).getByLabelText("Category name"), {
      target: { value: "  New category  " },
    });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(createCategoryFn).toHaveBeenCalledWith({
        data: { name: "New category" },
      }),
    );
    await waitFor(() =>
      expect(
        (within(form).getByLabelText("Category name") as HTMLInputElement)
          .disabled,
      ).toBe(true),
    );
    expect(
      (
        within(form).getByRole("button", {
          name: "Cancel",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    complete?.({ id: 4, name: "New category", createdAt: new Date() });
    await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["categories"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["posts"] });
  });

  it.each([
    [
      "en",
      "A category with this name already exists.",
      "Rename",
      "Category name",
    ],
    ["zh", "分类名称已存在", "重命名", "分类名称"],
  ] as const)("retains the rename draft and associates localized duplicate errors in %s", async (locale, message, rename, label) => {
    overwriteGetLocale(() => locale);
    vi.mocked(updateCategoryFn).mockRejectedValue(
      new Error(CATEGORY_DUPLICATE_NAME),
    );
    mount();
    fireEvent.click(screen.getAllByRole("button", { name: rename })[0]);
    const form = screen.getByRole("form", { name: rename });
    const input = within(form).getByLabelText(label) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Duplicate" } });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(message),
    );
    expect(input.value).toBe("Duplicate");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(
      screen.getByRole("alert").id,
    );
    expect(screen.queryByText(CATEGORY_DUPLICATE_NAME)).toBeNull();
    fireEvent.change(
      screen.getByRole("searchbox", {
        name: locale === "zh" ? "搜索分类" : "Search categories",
      }),
      { target: { value: "unrelated" } },
    );
    expect(screen.getByRole("form", { name: rename })).toBeTruthy();
  });

  it("cancels a rename without writing, then saves a trimmed rename and closes the editor", async () => {
    mount();
    fireEvent.click(screen.getAllByRole("button", { name: "Rename" })[0]);
    let form = screen.getByRole("form", { name: "Rename" });
    fireEvent.change(within(form).getByLabelText("Category name"), {
      target: { value: "Cancelled" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(updateCategoryFn).not.toHaveBeenCalled();
    expect(screen.queryByRole("form")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Rename" })[0]);
    form = screen.getByRole("form", { name: "Rename" });
    fireEvent.change(within(form).getByLabelText("Category name"), {
      target: { value: "  Renamed  " },
    });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(updateCategoryFn).toHaveBeenCalledWith({
        data: { id: 2, name: "Renamed" },
      }),
    );
    await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
  });

  it("keeps a failed creation draft and clears the error when the input is corrected", async () => {
    vi.mocked(createCategoryFn).mockRejectedValue(
      new Error("Permission denied"),
    );
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Add Category" }));
    const form = screen.getByRole("form", { name: "Add Category" });
    const input = within(form).getByLabelText(
      "Category name",
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Keep me" } });
    fireEvent.submit(form);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Permission denied"),
    );
    expect(input.value).toBe("Keep me");
    fireEvent.change(input, { target: { value: "Corrected" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("requires confirmation before deleting and keeps a failed delete open until explicitly cancelled", async () => {
    vi.mocked(deleteCategoryFn).mockRejectedValue(
      new Error("Delete unavailable"),
    );
    const { client } = mount();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[1]);
    let dialog = screen.getByRole("dialog", { name: "Delete Category" });
    expect(dialog.textContent).toContain("Beta");
    expect(dialog.textContent).toContain(
      "5 current editable post assignment(s)",
    );
    expect(dialog.textContent).toContain(
      "Existing public snapshots stay unchanged",
    );
    expect(deleteCategoryFn).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete Category" }),
    );
    await waitFor(() =>
      expect(within(dialog).getByRole("alert").textContent).toBe(
        "Delete unavailable",
      ),
    );
    expect(deleteCategoryFn).toHaveBeenCalledExactlyOnceWith({
      data: { id: 3 },
    });
    expect(invalidate).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    vi.mocked(deleteCategoryFn).mockResolvedValue({ success: true });
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[1]);
    dialog = screen.getByRole("dialog", { name: "Delete Category" });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete Category" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["categories"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["posts"] });
  });

  it("renders loading, load failure/retry and the true empty state separately", async () => {
    let fail: ((reason: Error) => void) | undefined;
    vi.mocked(getCategoriesManageFn).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
    mount({ pending: true, canManage: false });
    expect(screen.getByText("Loading categories…")).toBeTruthy();
    expect(screen.queryByText("No categories yet")).toBeNull();
    fail?.(new Error("Unavailable"));
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.queryByText("No categories yet")).toBeNull();
    vi.mocked(getCategoriesManageFn).mockResolvedValue([]);
    fireEvent.click(
      screen.getByRole("button", { name: "Failed to load. Retry" }),
    );
    await waitFor(() =>
      expect(screen.getByText("No categories yet")).toBeTruthy(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    "default",
    "fuwari",
  ])("retains CRUD and list controls in the %s theme", (name) => {
    theme.isFlare = false;
    theme.isFuwari = name === "fuwari";
    const { container } = mount();
    expect(
      screen.getByRole("heading", { level: 1, name: "Category Manager" }),
    ).toBeTruthy();
    expect(screen.getByRole("form", { name: "Add Category" })).toBeTruthy();
    expect(names()).toHaveLength(3);
    expect(container.querySelector(".flare-admin-page")).toBeNull();
    if (name === "fuwari")
      expect(container.querySelector(".fuwari-card-base")).not.toBeNull();
  });
});
