import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getLocale, overwriteGetLocale } from "@/paraglide/runtime";
import { CATEGORY_DUPLICATE_NAME } from "../category-errors";

const state = vi.hoisted(() => ({
  error: new Error("CATEGORY_DUPLICATE_NAME"),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({}),
  useQuery: () => ({ data: [], isError: false }),
  useMutation: () => ({ isError: true, error: state.error, isPending: false }),
}));
vi.mock("../api", () => ({
  createCategoryFn: vi.fn(),
  deleteCategoryFn: vi.fn(),
  updateCategoryFn: vi.fn(),
}));
vi.mock("../queries", () => ({ categoriesQueryOptions: {} }));
vi.mock("@/components/ui/confirmation-modal", () => ({ default: () => null }));
vi.mock("@/lib/theme-mode", () => ({ isFuwari: false, isFlare: true }));

import { CategoryManager } from "./category-manager";

const originalGetLocale = getLocale;
afterEach(() => overwriteGetLocale(originalGetLocale));

describe("category error localization", () => {
  it.each([
    ["en", "A category with this name already exists."],
    ["zh", "分类名称已存在"],
  ] as const)("localizes the duplicate-name code in %s", (locale, message) => {
    overwriteGetLocale(() => locale);
    state.error = new Error(CATEGORY_DUPLICATE_NAME);
    const html = renderToStaticMarkup(createElement(CategoryManager));
    expect(html).toContain(message);
    expect(html).not.toContain(CATEGORY_DUPLICATE_NAME);
  });

  it("preserves unrelated server errors", () => {
    overwriteGetLocale(() => "en");
    state.error = new Error("Permission denied");
    expect(renderToStaticMarkup(createElement(CategoryManager))).toContain(
      "Permission denied",
    );
  });
});
