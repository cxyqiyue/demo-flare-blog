// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SiteConfig } from "@/features/config/site-config.schema";
import { ImageRequestOriginContext } from "@/lib/image-request-policy";

const probe = vi.hoisted(() => ({ config: {} as SiteConfig }));
vi.mock("@tanstack/react-router", () => ({
  useLocation: ({
    select,
  }: {
    select: (location: { pathname: string }) => unknown;
  }) => select({ pathname: "/" }),
  useRouteContext: () => ({ siteConfig: probe.config }),
  ClientOnly: ({ children }: { children: ReactNode }) => children,
  Link: ({ to, ...props }: ComponentProps<"a"> & { to: string }) => (
    <a {...props} href={to} />
  ),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("./navbar", () => ({ Navbar: () => <nav /> }));
vi.mock("./index-widgets", () => ({
  IndexWidgets: () => null,
  LatestMoments: () => null,
}));
vi.mock("../components/back-to-top", () => ({ BackToTop: () => null }));
vi.mock("../components/social-links", () => ({ SocialLinks: () => null }));

import { FirstScreen } from "./first-screen";
import { Footer } from "./footer";
import { PublicLayout } from "./public-layout";

const external = "https://images.example/avatar-a.jpg";
function sources(avatar: string, homeBg = avatar) {
  probe.config = {
    ...probe.config,
    theme: { ...probe.config.theme, flare: { avatar, homeBg } },
  };
}
function tree() {
  return (
    <ImageRequestOriginContext.Provider value={window.location.origin}>
      <PublicLayout
        navOptions={[]}
        isSessionLoading={false}
        logout={async () => {}}
      >
        <h2>Content</h2>
      </PublicLayout>
    </ImageRequestOriginContext.Provider>
  );
}
beforeEach(() => {
  probe.config = {
    title: "Shell title",
    author: "Shell author",
    description: "Description",
    social: [],
    icons: {
      faviconSvg: "",
      faviconIco: "",
      favicon96: "",
      appleTouchIcon: "",
      webApp192: "",
      webApp512: "",
    },
    theme: {
      default: { navBarName: "Blog" },
      fuwari: { avatar: "", homeBg: "", primaryHue: 250 },
      flare: { avatar: external, homeBg: external },
    },
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Flare public shell image consumers", () => {
  it.each([
    ["/media/file/r2/avatar.png", "strict-origin-when-cross-origin"],
    [
      `${window.location.origin}/images/local.jpg`,
      "strict-origin-when-cross-origin",
    ],
    [external, "strict-origin-when-cross-origin"],
  ])("emits policy in SSR and hydrates all four images without mismatch for %s", async (source, policy) => {
    sources(source);
    const content = tree();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const recoverable = vi.fn();
    const container = document.createElement("div");
    vi.stubGlobal("window", undefined);
    const html = renderToString(content);
    vi.unstubAllGlobals();
    container.innerHTML = html;
    document.body.appendChild(container);
    const images = [...container.querySelectorAll("img")];
    expect(images).toHaveLength(4);
    for (const image of images) {
      expect(image.getAttribute("referrerpolicy")).toBe(policy);
      expect(image.getAttribute("crossorigin")).toBeNull();
    }
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(container, content, {
          onRecoverableError: recoverable,
        });
      });
      expect([...container.querySelectorAll("img")]).toEqual(images);
      expect(recoverable).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
    } finally {
      if (root) await act(async () => root?.unmount());
      container.remove();
    }
  });

  it.each([
    "ambient",
    "banner",
  ])("falls back both scenery surfaces after %s failure and restores A→B→A", (surface) => {
    const view = render(tree());
    const image = view.container.querySelector<HTMLImageElement>(
      surface === "ambient" ? ".flare-ambient img" : ".flare-banner img",
    )!;
    fireEvent.error(image);
    expect(view.container.querySelector(".flare-ambient")).toBeNull();
    expect(view.container.querySelector(".flare-banner img")).toBeNull();
    expect(
      view.container.querySelector(".flare-banner-fallback"),
    ).not.toBeNull();
    expect(view.container.querySelector("h1")?.textContent).toBe("Shell title");
    for (const next of ["/images/banner-b.jpg", external]) {
      sources(external, next);
      view.rerender(tree());
      expect(view.container.querySelector(".flare-banner-fallback")).toBeNull();
      const restored =
        view.container.querySelector<HTMLImageElement>(".flare-banner img")!;
      expect(restored.getAttribute("src")).toBe(next);
      expect(restored).not.toBe(image);
      expect(view.container.querySelector(".flare-ambient img")).not.toBeNull();
    }
  });

  it.each([
    "first",
    "footer",
  ])("keeps decorative %s avatar fallback round and recovers on source change", (consumer) => {
    const content = () =>
      consumer === "first" ? (
        <FirstScreen siteConfig={probe.config} />
      ) : (
        <Footer navOptions={[]} />
      );
    const view = render(content());
    fireEvent.error(view.container.querySelector("img")!);
    expect(view.container.querySelector("img")).toBeNull();
    const placeholder = view.container.querySelector(
      'span[aria-hidden="true"]',
    )!;
    expect(placeholder.classList.contains("rounded-full")).toBe(true);
    expect(placeholder.querySelector("svg")).not.toBeNull();
    for (const next of ["/images/avatar-b.jpg", external]) {
      sources(next);
      view.rerender(content());
      expect(view.container.querySelector("img")?.getAttribute("src")).toBe(
        next,
      );
    }
  });

  it("replays failures that occurred before hydration for avatars and scenery", async () => {
    const content = tree();
    const container = document.createElement("div");
    container.innerHTML = renderToString(content);
    document.body.appendChild(container);
    for (const image of container.querySelectorAll("img")) {
      Object.defineProperty(image, "complete", { value: true });
      Object.defineProperty(image, "naturalWidth", { value: 0 });
    }
    const originalUserAgent = navigator.userAgent;
    Object.defineProperty(navigator, "userAgent", {
      value: "test-browser",
      configurable: true,
    });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(container, content);
      });
      expect(container.querySelectorAll("img")).toHaveLength(0);
      expect(container.querySelector(".flare-ambient")).toBeNull();
      expect(container.querySelector(".flare-banner-fallback")).not.toBeNull();
      expect(
        container.querySelector(".flare-first-screen-author span svg"),
      ).not.toBeNull();
      expect(container.querySelector("footer span svg")).not.toBeNull();
    } finally {
      if (root) await act(async () => root?.unmount());
      Object.defineProperty(navigator, "userAgent", {
        value: originalUserAgent,
        configurable: true,
      });
      container.remove();
    }
  });

  it("uses the existing fallback with empty scenery and preserves the footer empty avatar", () => {
    sources("");
    const view = render(tree());
    expect(view.container.querySelectorAll("img")).toHaveLength(0);
    expect(
      view.container.querySelector(".flare-banner-fallback"),
    ).not.toBeNull();
    expect(view.container.querySelector("footer span svg")).not.toBeNull();
  });
});
