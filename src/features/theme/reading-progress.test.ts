// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement, type RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useReadingProgress } from "@/hooks/use-reading-progress";

const reading = vi.hoisted(() => ({ progress: null as number | null }));
vi.mock("@/hooks/use-reading-progress", () => ({
  useReadingProgress: vi.fn(),
}));
vi.mock("@/paraglide/messages", () => ({
  m: { post_reading_progress: () => "Reading progress" },
}));

import { ReadingProgress } from "./reading-progress";

const bodyRef: RefObject<HTMLElement | null> = { current: null };

beforeEach(() => {
  vi.clearAllMocks();
  reading.progress = null;
  vi.mocked(useReadingProgress).mockImplementation((_ref, enabled = true) =>
    enabled ? reading.progress : null,
  );
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe("ReadingProgress presentation", () => {
  it.each([
    ["unmeasured", true, null],
    ["disabled", false, 0.5],
  ] as const)("renders no progressbar while %s", (_state, enabled, progress) => {
    reading.progress = progress;
    render(createElement(ReadingProgress, { bodyRef, enabled }));
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(useReadingProgress).toHaveBeenCalledWith(bodyRef, enabled);
  });

  it("provides the translated accessible name and rounded percentage without a live region", () => {
    reading.progress = 0.376;
    render(createElement(ReadingProgress, { bodyRef, enabled: true }));
    const bar = screen.getByRole("progressbar", { name: "Reading progress" });
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("aria-valuenow")).toBe("38");
    expect(bar.children).toHaveLength(1);
    const fill = bar.firstElementChild as HTMLElement;
    expect(fill.style.transform).toBe("scaleX(0.376)");
    expect(fill.classList.contains("origin-left")).toBe(true);
    expect(bar.closest("[aria-live]")).toBeNull();
    expect(bar.querySelector("[aria-live]")).toBeNull();
  });

  it("updates zero, forward, reverse, and completed percentages on rerender", () => {
    reading.progress = 0;
    const view = render(
      createElement(ReadingProgress, { bodyRef, enabled: true }),
    );
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
    for (const progress of [0.8, 0.35, 1, 0]) {
      reading.progress = progress;
      view.rerender(createElement(ReadingProgress, { bodyRef, enabled: true }));
      expect(bar.getAttribute("aria-valuenow")).toBe(
        String(Math.round(progress * 100)),
      );
      expect((bar.firstElementChild as HTMLElement).style.transform).toBe(
        `scaleX(${progress})`,
      );
    }
    view.rerender(createElement(ReadingProgress, { bodyRef, enabled: false }));
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("portals the fixed, non-interactive, print-hidden bar outside an animated wrapper", () => {
    reading.progress = 0.5;
    const view = render(
      createElement(
        "main",
        {
          "data-testid": "animated-wrapper",
          style: { transform: "translateY(24px)", animation: "entry 150ms" },
        },
        createElement(ReadingProgress, { bodyRef, enabled: true }),
      ),
    );
    const bar = screen.getByRole("progressbar");
    expect(bar.parentElement).toBe(document.body);
    expect(bar.hasAttribute("data-reading-progress")).toBe(true);
    expect(screen.getByTestId("animated-wrapper").contains(bar)).toBe(false);
    expect(view.container.contains(bar)).toBe(false);
    for (const token of [
      "fixed",
      "top-0",
      "pointer-events-none",
      "print:hidden",
    ])
      expect(bar.classList.contains(token)).toBe(true);
    view.unmount();
    expect(bar.isConnected).toBe(false);
  });
});
