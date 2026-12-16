// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FlareDialog } from "@/components/ui/flare-dialog";

vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/paraglide/messages", () => ({
  m: {
    common_close: () => "Close",
    common_image_preview: () => "Image preview",
    common_view_full_image: () => "View full image",
    common_untitled: () => "Untitled",
    flare_image_load_failed: () => "Image failed to load",
    error_retry: () => "Retry",
  },
}));

import ZoomableImage from "./zoomable-image";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  document.body.style.overflow = "";
  vi.restoreAllMocks();
});

describe("Flare image preview", () => {
  it.each([
    [1600, 900],
    [900, 1600],
  ])("reserves intrinsic dimensions for %sx%s images before load", (width, height) => {
    const onLoad = vi.fn();
    render(
      createElement(ZoomableImage, {
        src: "/sized.jpg",
        alt: "Sized",
        width,
        height,
        onLoad,
      }),
    );
    const image = screen.getByRole("img", { name: "Sized" });
    expect(image.getAttribute("width")).toBe(String(width));
    expect(image.getAttribute("height")).toBe(String(height));
    expect(image.parentElement?.style.aspectRatio).toBe(`${width} / ${height}`);
    fireEvent.load(image);
    expect(onLoad).toHaveBeenCalledOnce();
    expect(image.className).toContain("opacity-100");
  });

  it("replaces a failed preview with a named retry and recovers on a new source", () => {
    const onError = vi.fn();
    const view = render(
      createElement(ZoomableImage, {
        src: "/broken.jpg",
        alt: "Landscape",
        onError,
      }),
    );
    fireEvent.error(screen.getByRole("img", { name: "Landscape" }));
    expect(onError).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("group", { name: "Landscape: Image failed to load" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "View full image: Landscape" }),
    ).toBeNull();
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    view.rerender(
      createElement(ZoomableImage, { src: "/recovered.jpg", alt: "Landscape" }),
    );
    expect(
      screen.getByRole("button", { name: "View full image: Landscape" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("img", { name: "Landscape" }).getAttribute("src"),
    ).toBe("/recovered.jpg");
  });

  it("handles cached load failures before hydration without exposing a broken preview button", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(
      true,
    );
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(
      0,
    );
    render(createElement(ZoomableImage, { src: "/cached-failure.jpg" }));
    expect(
      screen.getByRole("group", { name: "Image failed to load" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "View full image" }),
    ).toBeNull();
  });

  it("omits invalid intrinsic sizes", () => {
    render(
      createElement(ZoomableImage, {
        src: "/image.jpg",
        alt: "Unsized",
        width: -1,
        height: Number.NaN,
      }),
    );
    const image = screen.getByRole("img", { name: "Unsized" });
    expect(image.hasAttribute("width")).toBe(false);
    expect(image.hasAttribute("height")).toBe(false);
  });

  it("opens from a named button and removes the dialog and its controls on Escape", () => {
    document.body.style.overflow = "scroll";
    const ancestorClick = vi.fn();
    render(
      createElement(
        "div",
        { onClick: ancestorClick },
        createElement(ZoomableImage, {
          src: "/landscape.jpg",
          alt: "Mountain lake",
          width: 1600,
          height: 900,
          showHint: true,
        }),
      ),
    );
    const trigger = screen.getByRole("button", {
      name: "View full image: Mountain lake",
    });
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Close", hidden: true }),
    ).toBeNull();
    expect(document.body.style.overflow).toBe("scroll");

    trigger.focus();
    fireEvent.click(trigger);
    ancestorClick.mockClear();
    const dialog = screen.getByRole("dialog", { name: "Image preview" });
    expect(document.activeElement).toBe(dialog);
    expect(document.body.style.overflow).toBe("hidden");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(
      document.getElementById(dialog.getAttribute("aria-describedby")!)
        ?.textContent,
    ).toBe("Mountain lake");
    expect(dialog.className).toContain("max-h-dvh");
    const image = within(dialog).getByRole("img", { name: "Mountain lake" });
    expect(image.className).toContain("max-h-full");
    expect(image.className).toContain("object-contain");
    fireEvent.keyDown(dialog, { key: "Escape" });

    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Close", hidden: true }),
    ).toBeNull();
    expect(screen.getAllByRole("img", { name: "Mountain lake" })).toHaveLength(
      1,
    );
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe("scroll");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(ancestorClick).not.toHaveBeenCalled();
  });

  it("traps focus, names an untitled image, and closes from its button or backdrop", () => {
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
      {},
    ] as unknown as DOMRectList);
    render(createElement(ZoomableImage, { src: "/image.jpg" }));
    const trigger = screen.getByRole("button", { name: "View full image" });
    trigger.focus();
    fireEvent.click(trigger);
    let dialog = screen.getByRole("dialog", { name: "Image preview" });
    expect(
      document.getElementById(dialog.getAttribute("aria-describedby")!)
        ?.textContent,
    ).toBe("Untitled");
    const close = within(dialog).getByRole("button", { name: "Close" });
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(close);
    fireEvent.click(close);
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    dialog = screen.getByRole("dialog", { name: "Image preview" });
    const image = within(dialog).getByRole("presentation");
    fireEvent.click(image);
    expect(screen.getByRole("dialog", { name: "Image preview" })).toBe(dialog);
    fireEvent.click(image.parentElement!);
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  });

  it("keeps an underlying dialog locked and restores its image trigger", () => {
    const parentClose = vi.fn();
    const view = render(
      createElement(
        FlareDialog,
        { open: true, title: "Parent", onClose: parentClose },
        createElement(ZoomableImage, { src: "/image.jpg", alt: "Nested" }),
      ),
    );
    const trigger = screen.getByRole("button", {
      name: "View full image: Nested",
    });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Image preview" }), {
      key: "Escape",
    });
    expect(parentClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
    expect(
      screen.getByRole("dialog", { name: "Parent" }).parentElement?.inert,
    ).toBe(false);
    expect(document.body.style.overflow).toBe("hidden");
    view.unmount();
    expect(document.body.style.overflow).toBe("");
  });

  it("does not install hidden preview UI or alter scrolling when there is no source", () => {
    document.body.style.overflow = "clip";
    render(createElement(ZoomableImage, { alt: "Missing" }));
    expect(screen.queryByRole("button", { hidden: true })).toBeNull();
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(document.body.style.overflow).toBe("clip");
  });
});
