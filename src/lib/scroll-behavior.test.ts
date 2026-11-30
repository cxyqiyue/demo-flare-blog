// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { preferredScrollBehavior } from "./scroll-behavior";
afterEach(() => vi.unstubAllGlobals());
it("honors reduced motion and preserves smooth scroll when motion is allowed", () => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true })));
  expect(preferredScrollBehavior()).toBe("auto");
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
  expect(preferredScrollBehavior()).toBe("smooth");
});
