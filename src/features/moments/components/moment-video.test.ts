// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImageRequestOriginContext } from "@/lib/image-request-policy";
import { MomentVideo } from "./moment-video";

vi.mock("@/paraglide/messages", () => ({
  m: {
    moments_video_aria_label: () => "Video",
    moments_video_play: () => "Play",
    moments_video_unavailable: () => "Unavailable",
    moments_video_open_original: () => "Open original",
    error_retry: () => "Retry",
    moments_video_open_page: () => "Open page",
  },
}));

afterEach(cleanup);

const hostedId = "23906f7594f93a67460c24c466e1605d";
const hostedUrl = `https://video.dukda.com/w/${hostedId}`;
const hostedPoster = `https://video.dukda.com/_content/derived/${hostedId}/poster.jpg`;
const hostedStream = `https://video.dukda.com/_content/derived/${hostedId}/${hostedId}-720p.mp4`;

function withOrigin(url: string, origin: string | undefined) {
  return createElement(
    ImageRequestOriginContext.Provider,
    { value: origin },
    createElement(MomentVideo, { url }),
  );
}

describe("MomentVideo managed sources", () => {
  it("renders and plays a relative managed URL without parsing it as absolute", () => {
    const url = "/media/file/s3/folder/clip.mp4";
    const view = render(createElement(MomentVideo, { url }));
    expect(screen.getByText(url)).toBeTruthy();
    expect(screen.getByRole("link").getAttribute("href")).toBe(url);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(view.container.querySelector("video")?.getAttribute("src")).toBe(
      url,
    );
  });

  it("resets playback and failures when the source changes, including returning to an old source", () => {
    const view = render(createElement(MomentVideo, { url: "/images/a.mp4" }));
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    const video = view.container.querySelector("video");
    expect(video).not.toBeNull();
    if (video) fireEvent.error(video);
    expect(screen.getByRole("status")).toBeTruthy();
    view.rerender(createElement(MomentVideo, { url: "/images/b.mp4" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("button", { name: "Play" })).toBeTruthy();
    view.rerender(createElement(MomentVideo, { url: "/images/a.mp4" }));
    expect(screen.getByRole("button", { name: "Play" })).toBeTruthy();
  });

  it("offers a retry after a playback failure", () => {
    const view = render(
      createElement(MomentVideo, { url: "/images/retry.mp4" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    const video = view.container.querySelector("video");
    expect(video).not.toBeNull();
    fireEvent.error(video as HTMLVideoElement);
    expect(screen.getByRole("status")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(view.container.querySelector("video")?.getAttribute("src")).toBe(
      "/images/retry.mp4",
    );
  });

  it("does not render a protocol-relative video source", () => {
    const view = render(
      createElement(MomentVideo, { url: "//evil.test/images/clip.mp4" }),
    );
    expect(view.container.childElementCount).toBe(0);
  });
});

describe("MomentVideo hosted poster policy and recovery", () => {
  it.each([
    ["https://blog.example", "strict-origin-when-cross-origin"],
    [undefined, "strict-origin-when-cross-origin"],
    ["https://video.dukda.com", "strict-origin-when-cross-origin"],
  ])("keeps SSR and hydration policy consistent with origin %s", async (origin, policy) => {
    const element = withOrigin(hostedUrl, origin);
    const container = document.createElement("div");
    container.innerHTML = renderToString(element);
    const poster = container.querySelector("img");
    expect(poster?.getAttribute("src")).toBe(hostedPoster);
    expect(poster?.getAttribute("referrerpolicy")).toBe(policy);
    expect(poster?.getAttribute("crossorigin")).toBeNull();
    const onRecoverableError = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(container, element, { onRecoverableError });
      });
      expect(container.querySelector("img")).toBe(poster);
      expect(poster?.getAttribute("referrerpolicy")).toBe(policy);
      expect(onRecoverableError).not.toHaveBeenCalled();
    } finally {
      act(() => root?.unmount());
    }
  });

  it.each([
    [false, 0, false],
    [true, 640, false],
    [true, 0, true],
  ])("recovers the native pre-hydration image state complete=%s width=%s", async (complete, naturalWidth, failed) => {
    const element = withOrigin(hostedUrl, "https://blog.example");
    const container = document.createElement("div");
    container.innerHTML = renderToString(element);
    const originalPoster = container.querySelector("img") as HTMLImageElement;
    Object.defineProperties(originalPoster, {
      complete: { configurable: true, value: complete },
      naturalWidth: { configurable: true, value: naturalWidth },
    });
    const onRecoverableError = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(container, element, { onRecoverableError });
      });
      const controls = within(container);
      expect(controls.getByRole("button", { name: "Play" })).toBeTruthy();
      expect(onRecoverableError).not.toHaveBeenCalled();
      if (failed) {
        expect(container.querySelector("img")).toBeNull();
        fireEvent.click(controls.getByRole("button", { name: "Retry" }));
        const retriedPoster = container.querySelector("img");
        expect(retriedPoster).not.toBeNull();
        expect(retriedPoster).not.toBe(originalPoster);
        expect(retriedPoster?.getAttribute("referrerpolicy")).toBe(
          "strict-origin-when-cross-origin",
        );
        expect(controls.queryByRole("button", { name: "Retry" })).toBeNull();
      } else {
        expect(container.querySelector("img")).toBe(originalPoster);
        expect(controls.queryByRole("button", { name: "Retry" })).toBeNull();
      }
    } finally {
      act(() => root?.unmount());
    }
  });

  it("rechecks an immediately failed cached poster on each retry attempt", () => {
    const complete = vi
      .spyOn(HTMLImageElement.prototype, "complete", "get")
      .mockReturnValue(true);
    const naturalWidth = vi
      .spyOn(HTMLImageElement.prototype, "naturalWidth", "get")
      .mockReturnValue(0);
    try {
      const view = render(createElement(MomentVideo, { url: hostedUrl }));
      expect(view.container.querySelector("img")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(view.container.querySelector("img")).toBeNull();
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Play" })).toBeTruthy();
    } finally {
      complete.mockRestore();
      naturalWidth.mockRestore();
    }
  });

  it("hands playback to native controls without another poster request or overlay", () => {
    const view = render(withOrigin(hostedUrl, "https://blog.example"));
    const poster = view.container.querySelector("img");
    expect(poster?.getAttribute("referrerpolicy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(poster?.getAttribute("loading")).toBe("lazy");
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    const video = view.container.querySelector("video") as HTMLVideoElement;
    expect(video.getAttribute("src")).toBe(hostedStream);
    expect(video.hasAttribute("controls")).toBe(true);
    expect(video.hasAttribute("playsinline")).toBe(true);
    expect(video.hasAttribute("autoplay")).toBe(true);
    expect(video.getAttribute("preload")).toBe("metadata");
    expect(video.getAttribute("poster")).toBeNull();
    expect(video.getAttribute("crossorigin")).toBeNull();
    expect(view.container.querySelector("img")).toBeNull();
  });

  it("retries a failed preview independently and still permits play after repeated errors", () => {
    const view = render(createElement(MomentVideo, { url: hostedUrl }));
    fireEvent.error(view.container.querySelector("img") as HTMLImageElement);
    expect(view.container.querySelector("img")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    const play = screen.getByRole("button", { name: "Play" });
    const retry = screen.getByRole("button", { name: "Retry" });
    expect(play.contains(retry)).toBe(false);
    expect(view.container.querySelector("button button")).toBeNull();
    fireEvent.click(retry);
    const retriedPoster = view.container.querySelector("img");
    expect(retriedPoster?.getAttribute("src")).toBe(hostedPoster);
    expect(retriedPoster?.getAttribute("referrerpolicy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(view.container.querySelector("video")).toBeNull();
    fireEvent.error(retriedPoster as HTMLImageElement);
    fireEvent.click(play);
    expect(view.container.querySelector("video")?.getAttribute("src")).toBe(
      hostedStream,
    );
    expect(view.container.querySelector("img")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("retries a failed hosted stream without reintroducing a native poster", () => {
    const view = render(createElement(MomentVideo, { url: hostedUrl }));
    fireEvent.error(view.container.querySelector("img") as HTMLImageElement);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    const firstVideo = view.container.querySelector(
      "video",
    ) as HTMLVideoElement;
    fireEvent.error(firstVideo);
    expect(screen.getByRole("status")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    const retriedVideo = view.container.querySelector(
      "video",
    ) as HTMLVideoElement;
    expect(retriedVideo).not.toBe(firstVideo);
    expect(retriedVideo.getAttribute("src")).toBe(hostedStream);
    expect(retriedVideo.getAttribute("poster")).toBeNull();
    expect(view.container.querySelector("img")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("restores the hosted preview after switching away and back from failed or playing state", () => {
    const otherUrl =
      "https://video.dukda.com/w/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const view = render(createElement(MomentVideo, { url: hostedUrl }));
    fireEvent.error(view.container.querySelector("img") as HTMLImageElement);
    view.rerender(createElement(MomentVideo, { url: otherUrl }));
    expect(view.container.querySelector("img")).not.toBeNull();
    view.rerender(createElement(MomentVideo, { url: hostedUrl }));
    expect(view.container.querySelector("img")?.getAttribute("src")).toBe(
      hostedPoster,
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    view.rerender(createElement(MomentVideo, { url: otherUrl }));
    view.rerender(createElement(MomentVideo, { url: hostedUrl }));
    expect(view.container.querySelector("video")).toBeNull();
    expect(view.container.querySelector("img")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Play" })).toBeTruthy();
  });

  it("preserves the embed source and iframe request policy", () => {
    const view = render(
      createElement(MomentVideo, { url: "https://youtu.be/dQw4w9WgXcQ" }),
    );
    expect(view.container.querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    const iframe = view.container.querySelector("iframe");
    expect(iframe?.getAttribute("src")).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
    );
    expect(iframe?.getAttribute("referrerpolicy")).toBe(
      "strict-origin-when-cross-origin",
    );
  });
});
