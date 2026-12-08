// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AvatarImage } from "./avatar-image";

afterEach(cleanup);

describe("AvatarImage load recovery and Referer privacy", () => {
  it("replaces a failed image with a named fallback, calls onError once, and retries after each source change", () => {
    const onError = vi.fn();
    const view = render(createElement(AvatarImage, { src: "/images/a.png", name: "Alice", className: "size-10 rounded-full", onError }));
    const failed = screen.getByRole("img", { name: "Alice" });
    expect(failed.tagName).toBe("IMG");
    fireEvent.error(failed);
    expect(onError).toHaveBeenCalledOnce();
    const fallback = screen.getByRole("img", { name: "Alice" });
    expect(fallback.tagName).toBe("SPAN");
    expect(fallback.textContent).toBe("A");
    expect(fallback.className).toContain("size-10");
    view.rerender(createElement(AvatarImage, { src: "/images/b.png", name: "Alice" }));
    expect(screen.getByRole("img", { name: "Alice" }).tagName).toBe("IMG");
    view.rerender(createElement(AvatarImage, { src: "/images/a.png", name: "Alice" }));
    expect(screen.getByRole("img", { name: "Alice" }).tagName).toBe("IMG");
  });

  it("uses alt initials and preserves custom/decorative fallback semantics", () => {
    const view = render(createElement(AvatarImage, { alt: "Bob" }));
    expect(screen.getByRole("img", { name: "Bob" }).textContent).toBe("B");
    view.rerender(createElement(AvatarImage, { src: "", alt: "", fallback: "Guest" }));
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("Guest").getAttribute("aria-hidden")).toBe("true");
  });

  it.each([
    "https://avatars.example/images/avatar.png",
    "https://avatars.example/media/file/avatar.png",
    "//avatars.example/images/avatar.png",
    "/\\avatars.example/images/avatar.png",
    `${window.location.protocol}//${window.location.hostname}:65530/images/avatar.png`,
  ])("never sends the page Referer to a foreign origin with a managed-looking path: %s", (src) => {
    render(createElement(AvatarImage, { src, alt: "Remote" }));
    expect(screen.getByRole("img").getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(screen.getByRole("img").getAttribute("crossorigin")).toBe("anonymous");
  });

  it.each([
    "/images/avatar.png",
    "/media/file/avatar.png",
    `${window.location.origin}/images/avatar.png`,
  ])("retains same-origin media policy only for the actual origin: %s", (src) => {
    render(createElement(AvatarImage, { src, alt: "Local" }));
    expect(screen.getByRole("img").getAttribute("referrerpolicy")).toBe("strict-origin-when-cross-origin");
  });

  it("preserves an explicit caller referrerPolicy", () => {
    render(createElement(AvatarImage, { src: "/images/a.png", alt: "Private", referrerPolicy: "no-referrer" }));
    expect(screen.getByRole("img").getAttribute("referrerpolicy")).toBe("no-referrer");
  });
});
