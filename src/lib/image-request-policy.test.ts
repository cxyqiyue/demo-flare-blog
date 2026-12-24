import { describe, expect, it } from "vitest";
import { getImageReferrerPolicy } from "./image-request-policy";

const origin = "https://blog.example:8443";

describe("image request policy (server, without window)", () => {
  it.each([
    "/images/avatar.png",
    "/media/file/s3/photo.png",
    "images/avatar.png",
    `${origin}/images/avatar.png`,
    "//blog.example:8443/images/avatar.png",
  ])("retains the request origin Referer on the very first SSR load: %s", (source) => {
    expect(getImageReferrerPolicy(source, origin)).toBe(
      "strict-origin-when-cross-origin",
    );
  });

  it.each([
    "https://foreign.example/images/avatar.png",
    "//foreign.example/avatar.png",
    "https://blog.example/images/avatar.png",
    "http://blog.example:8443/images/avatar.png",
  ])("sends origin-only referrer to cross-origin http(s) sources: %s", (source) => {
    expect(getImageReferrerPolicy(source, origin)).toBe(
      "strict-origin-when-cross-origin",
    );
  });

  it.each([
    "/\\foreign.example/avatar.png",
    "\\\\foreign.example/avatar.png",
    "  //foreign.example/avatar.png",
    "\t//foreign.example/avatar.png",
    "data:image/png;base64,abc",
    "javascript:alert(1)",
    "http://[invalid",
  ])("fails closed for ambiguous or non-http(s) sources: %s", (source) => {
    expect(getImageReferrerPolicy(source, origin)).toBe("no-referrer");
  });

  it("without a trusted origin, uses safe default for http(s)/relative and no-referrer for ambiguous schemes", () => {
    // Absolute http(s) URL: can't prove same-origin, but strict-origin-when-cross-origin
    // only sends origin (no path) cross-origin and is browser default.
    expect(getImageReferrerPolicy(`${origin}/images/avatar.png`)).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(
      getImageReferrerPolicy("https://foreign.example/images/avatar.png"),
    ).toBe("strict-origin-when-cross-origin");
    expect(
      getImageReferrerPolicy(" /\\foreign.example/images/avatar.png"),
    ).toBe("no-referrer");
    expect(getImageReferrerPolicy("/images/avatar.png")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(
      getImageReferrerPolicy("/images/avatar.png", "data:text/plain,x"),
    ).toBe("no-referrer");
  });
});
