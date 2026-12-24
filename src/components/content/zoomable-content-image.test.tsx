// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/content/image-lightbox", () => ({
  ImageLightbox: () => null,
}));
vi.mock("@/paraglide/messages", () => ({
  m: {
    common_image_preview: () => "Image preview",
    common_view_full_image: () => "View full image",
    flare_image_load_failed: () => "Image failed to load",
    error_retry: () => "Retry",
  },
}));

import { ZoomableContentImage } from "./zoomable-content-image";

afterEach(cleanup);

describe("content image recovery", () => {
  it("recovers inline comment images without opening a lightbox", () => {
    render(
      createElement(ZoomableContentImage, {
        src: "/media/file/s3/comment.png",
        alt: "Comment",
        zoomable: false,
      }),
    );
    expect(screen.queryByRole("button")).toBeNull();
    fireEvent.error(screen.getByRole("img"));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByRole("img").getAttribute("referrerpolicy")).toBe(
      "strict-origin-when-cross-origin",
    );
  });
  it("loads foreign images without requiring CORS and sends only the origin Referer", () => {
    render(
      createElement(ZoomableContentImage, {
        src: "https://foreign.test/a.jpg",
        alt: "Photo",
      }),
    );
    const image = screen.getByRole("img");
    expect(image.getAttribute("crossorigin")).toBeNull();
    expect(image.getAttribute("referrerpolicy")).toBe(
      "strict-origin-when-cross-origin",
    );
  });

  it("preserves same-origin Referer semantics for managed media", () => {
    render(
      createElement(ZoomableContentImage, {
        src: "/media/file/s3/a.jpg",
        alt: "Photo",
      }),
    );
    expect(screen.getByRole("img").getAttribute("referrerpolicy")).toBe(
      "strict-origin-when-cross-origin",
    );
  });

  it("offers an accessible retry after failure and starts fresh when the source changes", () => {
    const view = render(
      createElement(ZoomableContentImage, {
        src: "/images/a.jpg",
        alt: "Photo",
      }),
    );
    fireEvent.error(screen.getByRole("img"));
    expect(screen.getByRole("status").textContent).toBe("Image failed to load");
    expect(
      screen.queryByRole("button", { name: "View full image" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByRole("img").getAttribute("src")).toBe("/images/a.jpg");
    fireEvent.error(screen.getByRole("img"));
    view.rerender(
      createElement(ZoomableContentImage, {
        src: "/images/b.jpg",
        alt: "New photo",
      }),
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("img").getAttribute("src")).toBe("/images/b.jpg");
    view.rerender(
      createElement(ZoomableContentImage, {
        src: "/images/a.jpg",
        alt: "Photo",
      }),
    );
    expect(screen.getByRole("img").getAttribute("src")).toBe("/images/a.jpg");
  });
});
