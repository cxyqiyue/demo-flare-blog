// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommentImageHostingConfig } from "../image-hosting.schema";
import { IMGBB_UPLOAD_PAGE } from "../image-hosting.schema";

const state = vi.hoisted(() => ({
  data: null as CommentImageHostingConfig | null,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: state.data }),
}));
vi.mock("@/features/image-hosting/api/image-hosting.api", () => ({
  getCommentImageHostingConfigFn: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { useCommentImageUploader } from "./use-comment-image-upload";

let inputs: HTMLInputElement[];
beforeEach(() => {
  state.data = null;
  inputs = [];
  vi.spyOn(window, "open").mockReturnValue(null);
  const createElement = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag, options) => {
    const element = createElement(tag, options);
    if (tag === "input") {
      const input = element as HTMLInputElement;
      inputs.push(input);
      input.click = () => input.dispatchEvent(new Event("cancel"));
    }
    return element;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function enabled(
  providerCategory: CommentImageHostingConfig["providerCategory"],
  providerType?: "imgbb" | "ffsky",
) {
  state.data = {
    enabled: true,
    providerCategory,
    providerType,
  } as CommentImageHostingConfig;
}

describe("comment upload channel selection", () => {
  it.each([
    "r2-native",
    "s3",
    "telegram",
    "discord",
    "huggingface",
    "webdav",
  ] as const)("opens the file picker for %s and resolves cancellation", async (provider) => {
    enabled(provider);
    const { result } = renderHook(useCommentImageUploader);
    expect(await result.current.openUpload()).toEqual([]);
    expect(inputs).toHaveLength(1);
    expect(inputs[0].multiple).toBe(true);
    expect(inputs[0].accept).toContain("image/png");
    expect(window.open).not.toHaveBeenCalled();
  });
  it("uses the authenticated file upload path for ffsky API instances", async () => {
    enabled("api-key", "ffsky");
    const { result } = renderHook(useCommentImageUploader);
    expect(await result.current.openUpload()).toEqual([]);
    expect(inputs).toHaveLength(1);
    expect(window.open).not.toHaveBeenCalled();
  });
  it("opens the external web uploader only for explicit ImgBB", async () => {
    enabled("api-key", "imgbb");
    const { result } = renderHook(useCommentImageUploader);
    expect(await result.current.openUpload()).toEqual([]);
    expect(inputs).toHaveLength(0);
    expect(window.open).toHaveBeenCalledWith(
      IMGBB_UPLOAD_PAGE,
      expect.stringMatching(/^imgbb_/),
      expect.any(String),
    );
  });
  it("does nothing without an enabled channel and observes later disablement", async () => {
    enabled("s3");
    const view = renderHook(useCommentImageUploader);
    state.data = { ...state.data!, enabled: false };
    view.rerender();
    expect(await view.result.current.openUpload()).toEqual([]);
    expect(inputs).toHaveLength(0);
    expect(window.open).not.toHaveBeenCalled();
    state.data = null;
    view.rerender();
    expect(await view.result.current.openUpload()).toEqual([]);
  });
});
