// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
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
  it("recovers after failure without losing caller callbacks and resets on a new source", () => {
    const onError = vi.fn();
    const onLoad = vi.fn();
    const view = render(
      <Component
        src="/images/a.png"
        alt="Photo"
        onError={onError}
        onLoad={onLoad}
      />,
    );
    const original = screen.getByRole("img");
    fireEvent.error(original);
    expect(onError).toHaveBeenCalledOnce();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("status")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "error_retry" }));
    const retried = screen.getByRole("img");
    expect(retried).not.toBe(original);
    expect(retried.getAttribute("src")).toBe("/images/a.png");
    fireEvent.load(retried);
    expect(onLoad).toHaveBeenCalledOnce();
    fireEvent.error(retried);
    view.rerender(<Component src="/images/b.png" alt="Photo" />);
    expect(screen.getByRole("img").getAttribute("src")).toBe("/images/b.png");
    view.rerender(<Component src="/images/a.png" alt="Photo" />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("detects an image failure that completed before hydration", async () => {
    const element = <Component src="/images/failed.png" alt="Photo" />;
    const container = document.createElement("div");
    container.innerHTML = renderToString(element);
    document.body.appendChild(container);
    const image = container.querySelector("img")!;
    Object.defineProperty(image, "complete", { value: true });
    Object.defineProperty(image, "naturalWidth", { value: 0 });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(container, element);
      });
      expect(container.querySelector("img")).toBeNull();
      expect(container.querySelector('[role="status"]')).not.toBeNull();
    } finally {
      if (root) await act(async () => root?.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["https://external.test/photo.png", "strict-origin-when-cross-origin"],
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
