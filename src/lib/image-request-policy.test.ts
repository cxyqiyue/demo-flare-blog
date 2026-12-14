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
    "/\\foreign.example/avatar.png",
    "\\\\foreign.example/avatar.png",
    "  //foreign.example/avatar.png",
    "\t//foreign.example/avatar.png",
    "https://blog.example/images/avatar.png",
    "http://blog.example:8443/images/avatar.png",
    "data:image/png;base64,abc",
    "javascript:alert(1)",
    "http://[invalid",
  ])("never treats a foreign/ambiguous source as same-origin: %s", (source) => {
    expect(getImageReferrerPolicy(source, origin)).toBe("no-referrer");
  });

  it("fails closed without a trusted HTTP origin and does not infer a site from a managed-looking path", () => {
    expect(getImageReferrerPolicy(`${origin}/images/avatar.png`)).toBe(
      "no-referrer",
    );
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
