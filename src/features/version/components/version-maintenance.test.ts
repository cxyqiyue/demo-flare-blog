// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ theme: "flare" }));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return state.theme === "flare";
  },
  get isFuwari() {
    return state.theme === "fuwari";
  },
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({}),
  useQuery: () => ({ data: undefined, isError: false, isPending: false }),
  useMutation: () => ({ isError: false, isPending: false }),
}));
vi.mock("@/features/version/api/version.api", () => ({
  forceCheckUpdateFn: vi.fn(),
}));
vi.mock("@/features/version/queries", () => ({
  updateCheckQuery: { queryKey: ["version"] },
}));

import { VersionMaintenance } from "./version-maintenance";

beforeEach(() => vi.stubGlobal("__APP_VERSION__", "1.5.2"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("version maintenance heading typography", () => {
  it("uses the Flare heading font", () => {
    state.theme = "flare";
    render(createElement(VersionMaintenance));
    const heading = screen.getByRole("heading", { level: 3 });
    expect(heading.className).toContain("font-semibold");
    expect(heading.className).not.toContain("font-serif");
  });

  it.each([
    "default",
    "fuwari",
  ])("preserves the legacy heading in %s", (theme) => {
    state.theme = theme;
    render(createElement(VersionMaintenance));
    expect(screen.getByRole("heading", { level: 3 }).className).toBe(
      "text-lg font-serif font-medium text-foreground tracking-tight",
    );
  });
});
