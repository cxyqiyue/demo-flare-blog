// @vitest-environment jsdom
import { act, createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ImageRequestOriginContext } from "@/lib/image-request-policy";
import { AvatarImage } from "./avatar-image";

describe("image policy SSR and hydration", () => {
  it("recovers an image that failed before hydration attached listeners", async () => {
    const onError = vi.fn();
    const tree = createElement(AvatarImage, {
      src: "https://foreign.example/missing.png",
      name: "A",
      onError,
    });
    const container = document.createElement("div");
    container.innerHTML = renderToString(tree);
    document.body.appendChild(container);
    const image = container.querySelector("img")!;
    Object.defineProperty(image, "complete", { value: true });
    Object.defineProperty(image, "naturalWidth", { value: 0 });
    const originalUserAgent = navigator.userAgent;
    Object.defineProperty(navigator, "userAgent", {
      value: "test-browser",
      configurable: true,
    });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(container, tree);
      });
      expect(onError).toHaveBeenCalledTimes(1);
      expect(container.querySelector("img")).toBeNull();
      expect(container.querySelector("span")?.textContent).toBe("A");
    } finally {
      if (root) await act(async () => root?.unmount());
      Object.defineProperty(navigator, "userAgent", {
        value: originalUserAgent,
        configurable: true,
      });
      container.remove();
      vi.unstubAllGlobals();
    }
  });
  it.each([
    ["/images/avatar.png", "strict-origin-when-cross-origin"],
    [
      `${window.location.origin}/media/file/s3/avatar.png`,
      "strict-origin-when-cross-origin",
    ],
    [
      "https://foreign.example/images/avatar.png",
      "strict-origin-when-cross-origin",
    ],
  ])("has the correct policy before hydration and never mismatches for %s", async (src, policy) => {
    const origin = window.location.origin;
    const tree = createElement(
      ImageRequestOriginContext.Provider,
      { value: origin },
      createElement(AvatarImage, { src, alt: "SSR avatar" }),
    );
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    const container = document.createElement("div");
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      vi.stubGlobal("window", undefined);
      const html = renderToString(tree);
      vi.unstubAllGlobals();
      container.innerHTML = html;
      document.body.appendChild(container);
      const serverImage = container.querySelector("img")!;
      expect(serverImage.getAttribute("referrerpolicy")).toBe(policy);
      expect(serverImage.getAttribute("crossorigin")).toBeNull();
      const recoverable = vi.fn();
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      await act(async () => {
        root = hydrateRoot(container, tree, {
          onRecoverableError: recoverable,
        });
      });
      expect(container.querySelector("img")).toBe(serverImage);
      expect(serverImage.getAttribute("referrerpolicy")).toBe(policy);
      expect(recoverable).not.toHaveBeenCalled();
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      if (root) await act(async () => root?.unmount());
      container.remove();
      vi.unstubAllGlobals();
      consoleError.mockRestore();
    }
  });
});
