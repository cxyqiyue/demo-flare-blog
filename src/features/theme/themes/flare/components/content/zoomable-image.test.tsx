// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImageRequestOriginContext } from "@/lib/image-request-policy";

vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ui/flare-dialog", () => ({
  FlareDialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? createElement("div", { role: "dialog" }, children) : null,
}));
vi.mock("@/paraglide/messages", () => ({
  m: {
    common_image_preview: () => "Image preview",
    common_untitled: () => "Untitled",
    common_view_full_image: () => "View full image",
    flare_image_load_failed: () => "Image failed",
    error_retry: () => "Retry",
  },
}));

import ZoomableImage from "./zoomable-image";

afterEach(cleanup);

const origin = "http://localhost:3000";
function image(src: string, props = {}) {
  return createElement(
    ImageRequestOriginContext.Provider,
    { value: origin },
    createElement(ZoomableImage, { src, alt: "Article photo", ...props }),
  );
}

describe("Flare article image request policy", () => {
  it("retries a failed Post image and can open it after recovery", () => {
    render(image("/media/file/s3/photo.png"));
    const original = screen.getByRole("img");
    fireEvent.error(original);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Image failed");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    const retried = screen.getByRole("img");
    expect(retried).not.toBe(original);
    expect(retried.getAttribute("src")).toBe("/media/file/s3/photo.png");
    fireEvent.load(retried);
    fireEvent.click(
      screen.getByRole("button", { name: "View full image: Article photo" }),
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
  it.each([
    [
      "http://127.0.0.1:4318/image/post-cover.svg",
      "strict-origin-when-cross-origin",
    ],
    ["/media/file/s3/photo.png", "strict-origin-when-cross-origin"],
    [`${origin}/media/file/s3/photo.png`, "strict-origin-when-cross-origin"],
  ])("keeps the policy in SSR, the rendered image and its lightbox: %s", (src, policy) => {
    const html = renderToString(image(src));
    const ssr = document.createElement("div");
    ssr.innerHTML = html;
    expect(ssr.querySelector("img")?.getAttribute("referrerpolicy")).toBe(
      policy,
    );
    render(image(src));
    expect(screen.getByRole("img").getAttribute("referrerpolicy")).toBe(policy);
    expect(screen.getByRole("img").getAttribute("crossorigin")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "View full image: Article photo" }),
    );
    const lightbox = screen.getByRole("dialog").querySelector("img");
    expect(lightbox?.getAttribute("referrerpolicy")).toBe(policy);
    expect(lightbox?.getAttribute("crossorigin")).toBeNull();
  });

  it("preserves explicitly requested image policy for the lightbox too", () => {
    render(image("/images/local.png", { referrerPolicy: "no-referrer" }));
    fireEvent.click(
      screen.getByRole("button", { name: "View full image: Article photo" }),
    );
    expect(
      screen
        .getAllByRole("img")
        .every(
          (entry) => entry.getAttribute("referrerpolicy") === "no-referrer",
        ),
    ).toBe(true);
  });
});
