// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getLocale, overwriteGetLocale } from "@/paraglide/runtime";

vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({}),
  useQuery: () => ({
    data: [
      { id: 1, name: "Active skill", description: "In use", postCount: 2 },
      { id: 2, name: "Unused skill", description: "No posts", postCount: 0 },
      {
        id: 3,
        name: "Another unused skill",
        description: "No posts",
        postCount: 0,
      },
    ],
    isLoading: false,
    isError: false,
  }),
  useMutation: () => ({ isPending: false }),
}));
vi.mock("@/features/skills/api/skills.api", () => ({
  createSkillFn: vi.fn(),
  updateSkillFn: vi.fn(),
  deleteSkillFn: vi.fn(),
  importSkillsFn: vi.fn(),
}));
vi.mock("@/features/skills/queries", () => ({
  skillsAdminQueryOptions: vi.fn(),
  SKILLS_KEYS: { admin: ["skills", "admin"] },
}));
vi.mock("@/components/ui/confirmation-modal", () => ({ default: () => null }));

import { SkillManager } from "./skill-manager";

const originalGetLocale = getLocale;
afterEach(() => {
  cleanup();
  overwriteGetLocale(originalGetLocale);
});

function expectStat(label: string, value: string) {
  const term = screen.getByText(label, { exact: true });
  expect(term.tagName).toBe("DT");
  expect(term.closest("dl")).not.toBeNull();
  const definition = term.nextElementSibling;
  expect(definition?.tagName).toBe("DD");
  expect(definition?.textContent).toBe(value);
  expect(definition?.className).toContain("tabular-nums");
}

describe("Flare skills summary", () => {
  it.each([
    ["en", "Total Skills", "In Use", "Unused"],
    ["zh", "技能总数", "使用中", "未使用"],
  ] as const)("pairs every count with its translated label in %s", (locale, total, active, empty) => {
    overwriteGetLocale(() => locale);
    render(createElement(SkillManager));

    expectStat(total, "3");
    expectStat(active, "1");
    expectStat(empty, "2");
    expect(screen.queryByText("3 / 1 / 2", { exact: true })).toBeNull();
  });

  it("keeps summary counts for all skills when the list is filtered", () => {
    overwriteGetLocale(() => "en");
    render(createElement(SkillManager));
    const search = screen
      .getAllByRole("textbox")
      .find((input) => input.tagName === "INPUT");
    expect(search).toBeDefined();
    fireEvent.change(search as HTMLInputElement, {
      target: { value: "Active skill" },
    });

    expect(screen.getByRole("heading", { name: "Active skill" })).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Unused skill" })).toBeNull();
    expectStat("Total Skills", "3");
    expectStat("In Use", "1");
    expectStat("Unused", "2");
  });
});
