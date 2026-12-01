// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const theme = vi.hoisted(() => ({ isFlare: false, isFuwari: false }));
vi.mock("@/lib/theme-mode", () => theme);
vi.mock("@/paraglide/messages", () => ({
  m: {
    admin_pagination_info: ({
      startItem,
      endItem,
      totalItems,
    }: {
      startItem: number;
      endItem: number;
      totalItems: number;
    }) => `${startItem}-${endItem} of ${totalItems}`,
    pagination_prev: () => "Previous",
    pagination_next: () => "Next",
    pagination_page: ({ page, pages }: { page: number; pages: number }) =>
      `Page ${page} of ${pages}`,
  },
}));

import { AdminPagination } from "./admin-pagination";

afterEach(cleanup);

describe.each([
  "default",
  "fuwari",
  "flare",
] as const)("%s admin pagination", (name) => {
  function setTheme() {
    theme.isFlare = name === "flare";
    theme.isFuwari = name === "fuwari";
  }
  it("keeps an empty out-of-range page recoverable and never shows a reversed range", () => {
    setTheme();
    const onPageChange = vi.fn();
    render(
      createElement(AdminPagination, {
        currentPage: 3,
        totalPages: 0,
        totalItems: 0,
        itemsPerPage: 20,
        currentPageItemCount: 0,
        onPageChange,
      }),
    );
    expect(screen.getByText("0-0 of 0")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Next" }).hasAttribute("disabled"),
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(onPageChange).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByRole("button", { name: "Page 1 of 1" }));
    expect(onPageChange).toHaveBeenLastCalledWith(1);
  });
  it("disables all navigation buttons during a batch", () => {
    setTheme();
    const onPageChange = vi.fn();
    render(
      createElement(AdminPagination, {
        currentPage: 2,
        totalPages: 3,
        totalItems: 50,
        itemsPerPage: 20,
        currentPageItemCount: 20,
        onPageChange,
        disabled: true,
      }),
    );
    for (const button of screen.getAllByRole("button")) {
      expect(button.hasAttribute("disabled")).toBe(true);
      fireEvent.click(button);
    }
    expect(onPageChange).not.toHaveBeenCalled();
  });
});
