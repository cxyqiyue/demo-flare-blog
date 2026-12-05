import { describe, expect, it } from "vitest";
import { getFlareHeadingOffset } from "./toc-offset";

describe("Flare TOC heading offset", () => {
  it("positions a target below the visible navbar and safety gap", () => {
    expect(
      getFlareHeadingOffset({ top: 12, bottom: 96, height: 84 }, 800),
    ).toBe(108);
  });

  it("uses the visible portion when the navbar is clipped above the viewport", () => {
    expect(
      getFlareHeadingOffset({ top: -20, bottom: 48, height: 68 }, 800),
    ).toBe(60);
  });

  it("uses only the safety gap when navbar is absent, hidden, or offscreen", () => {
    expect(getFlareHeadingOffset(null, 800)).toBe(12);
    expect(
      getFlareHeadingOffset({ top: 12, bottom: 96, height: 84 }, 800, false),
    ).toBe(12);
    expect(
      getFlareHeadingOffset({ top: 900, bottom: 950, height: 50 }, 800),
    ).toBe(12);
  });

  it("rejects invalid bounds and viewport sizes", () => {
    expect(getFlareHeadingOffset({ top: 0, bottom: 0, height: 0 }, 800)).toBe(
      12,
    );
    expect(
      getFlareHeadingOffset({ top: 0, bottom: 20, height: 20 }, Number.NaN),
    ).toBe(12);
    expect(
      getFlareHeadingOffset(
        { top: 0, bottom: Number.POSITIVE_INFINITY, height: 20 },
        800,
      ),
    ).toBe(12);
  });
});
