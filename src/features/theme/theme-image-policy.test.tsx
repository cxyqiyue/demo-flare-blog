// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImageRequestOriginContext } from "@/lib/image-request-policy";
import DefaultImage from "./themes/default/components/content/zoomable-image";
import FuwariImage from "./themes/fuwari/components/content/zoomable-image";

vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
afterEach(cleanup);

describe.each([
  ["default", DefaultImage],
  ["fuwari", FuwariImage],
] as const)("%s Post image compatibility", (_theme, Component) => {
  it.each([
    ["https://external.test/photo.png", "no-referrer"],
    ["/media/file/s3/photo.png", "strict-origin-when-cross-origin"],
  ])("uses the same policy in SSR, thumbnail and lightbox for %s", (src, policy) => {
    const element = createElement(
      ImageRequestOriginContext.Provider,
      { value: "https://blog.test" },
      createElement(Component, { src, alt: "Photo" }),
    );
    expect(renderToString(element)).toContain(
      'referrerPolicy="' + policy + '"',
    );
    render(element);
    expect(screen.getByRole("img").getAttribute("referrerpolicy")).toBe(policy);
    fireEvent.click(
      screen.getByRole("button", { name: "common_view_full_image: Photo" }),
    );
    const lightbox = screen.getByRole("dialog").querySelector("img");
    expect(lightbox?.getAttribute("referrerpolicy")).toBe(policy);
    expect(lightbox?.getAttribute("crossorigin")).toBeNull();
  });
});
