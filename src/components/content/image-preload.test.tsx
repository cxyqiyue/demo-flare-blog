// @vitest-environment jsdom
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BackgroundLayer } from "@/features/theme/themes/default/components/background-layer";
import { ImageRequestOriginContext } from "@/lib/image-request-policy";
import { ImagePreload } from "./image-preload";

vi.mock("@tanstack/react-router", () => ({
  useRouterState: ({
    select,
  }: {
    select: (state: { location: { pathname: string } }) => unknown;
  }) => select({ location: { pathname: "/" } }),
}));

describe("image preload policy", () => {
  it("keeps default theme scenery and preload requests consistent", () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(
      <ImageRequestOriginContext.Provider value="https://blog.test">
        <BackgroundLayer
          background={{
            homeImage: "https://external.test/banner.png",
            globalImage: "/images/background.png",
            light: { opacity: 0.2 },
            dark: { opacity: 0.3 },
            backdropBlur: 0,
            transitionDuration: 200,
          }}
        />
      </ImageRequestOriginContext.Provider>,
    );
    for (const image of container.querySelectorAll("img")) {
      const hint = [...container.querySelectorAll('link[rel="preload"]')].find(
        (link) => link.getAttribute("href") === image.getAttribute("src"),
      );
      expect(image.getAttribute("referrerpolicy")).toBe(
        hint?.getAttribute("referrerpolicy"),
      );
      expect(image.style.objectFit).toBe("cover");
      expect(image.getAttribute("alt")).toBe("");
    }
    expect(container.querySelectorAll("img")).toHaveLength(2);
  });
  it.each([
    ["https://external.test/banner.png", "strict-origin-when-cross-origin"],
    ["https://blog.test/images/banner.png", "strict-origin-when-cross-origin"],
    ["/media/file/s3/banner.png", "strict-origin-when-cross-origin"],
  ])("uses the image policy in the server-rendered hint for %s", (src, policy) => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(
      <ImageRequestOriginContext.Provider value="https://blog.test">
        <ImagePreload src={src} />
      </ImageRequestOriginContext.Provider>,
    );
    expect(
      container
        .querySelector('link[rel="preload"]')
        ?.getAttribute("referrerpolicy"),
    ).toBe(policy);
  });
});
