// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { type ComponentProps, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SiteConfig } from "@/features/config/site-config.schema";
import type { PublicLayoutProps } from "@/features/theme/contract/layouts";

const probe = vi.hoisted(() => ({
  location: { pathname: "/", href: "/" },
  config: {} as SiteConfig,
}));
vi.mock("@tanstack/react-router", () => ({
  useLocation: ({
    select,
  }: {
    select: (location: typeof probe.location) => unknown;
  }) => select(probe.location),
  useRouteContext: () => ({ siteConfig: probe.config }),
  Link: ({
    to,
    children,
    activeOptions: _options,
    activeProps: _active,
    ...props
  }: ComponentProps<"a"> & {
    to: string;
    activeOptions?: unknown;
    activeProps?: unknown;
  }) => createElement("a", { ...props, href: to }, children),
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));
vi.mock("@/lib/theme-mode", () => ({ isFlare: true, isFuwari: false }));
vi.mock("@/paraglide/runtime", () => ({
  getLocale: () => "en",
  setLocale: vi.fn(),
}));
vi.mock("@/components/common/theme-toggle", () => ({
  ThemeToggle: ({ className }: { className?: string }) =>
    createElement("button", { type: "button", className }, "Theme"),
}));
vi.mock("./index-widgets", () => ({
  IndexWidgets: () => createElement("aside", { "aria-label": "Index widgets" }),
  LatestMoments: () =>
    createElement("aside", { "aria-label": "Recent moments" }),
}));
vi.mock("./footer", () => ({
  Footer: () => createElement("footer", null, "Footer"),
}));
vi.mock("../components/back-to-top", () => ({ BackToTop: () => null }));

import { PublicLayout } from "./public-layout";

const navOptions: PublicLayoutProps["navOptions"] = [
  { id: "home", to: "/", label: "Home" },
  { id: "posts", to: "/posts", label: "Posts" },
];
const layoutProps: PublicLayoutProps = {
  children: createElement("h2", null, "Latest posts"),
  navOptions,
  isSessionLoading: false,
  logout: vi.fn(async () => {}),
};
function shell(props: Partial<PublicLayoutProps> = {}) {
  return createElement(PublicLayout, { ...layoutProps, ...props });
}
function openMenu() {
  const trigger = screen.getByRole("button", { name: "common_open_menu" });
  fireEvent.click(trigger);
  const menu = document.getElementById(
    trigger.getAttribute("aria-controls") ?? "",
  );
  if (!menu) throw new Error("Expanded public navigation missing");
  return { trigger, menu };
}

beforeEach(() => {
  probe.location = { pathname: "/", href: "/" };
  probe.config = {
    title: "A title with a very long unbroken suffix " + "Flare".repeat(35),
    author: "The author",
    description: "A place for articles and moments",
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
      flare: { avatar: "", homeBg: "" },
    },
  };
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("scrollY", 0);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Flare public identity and route shells", () => {
  it.each([
    "/",
    "/posts",
    "/search",
    "/post/example",
    "/about",
  ])("offers a keyboard skip link before navigation on %s", (pathname) => {
    probe.location = { pathname, href: pathname };
    const view = render(shell());
    const skip = screen.getByRole("link", { name: "flare_skip_to_content" });
    expect(skip.getAttribute("href")).toBe("#flare-main");
    expect(view.container.querySelector("a")).toBe(skip);
    fireEvent.click(skip);
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("exposes one real home h1 outside the decorative scenery and focuses the reading target", () => {
    render(shell());
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe(probe.config.title);
    expect(heading.closest('[aria-hidden="true"]')).toBeNull();
    expect(screen.getByText("The author")).toBeDefined();
    expect(screen.getByText(probe.config.description)).toBeDefined();
    const cue = screen.getByRole("link", { name: "flare_home_continue" });
    expect(cue.getAttribute("href")).toBe("#flare-main");
    fireEvent.click(cue);
    expect(document.activeElement).toBe(screen.getByRole("main"));
    expect(
      screen.getByRole("complementary", { name: "Index widgets" }),
    ).toBeDefined();
    expect(
      screen.getByRole("complementary", { name: "Recent moments" }),
    ).toBeDefined();
  });

  it("degrades without author/avatar/social and ignores whitespace-only social entries", () => {
    probe.config = {
      ...probe.config,
      author: "",
      description: "",
      social: [{ platform: "custom", url: "   ", label: "Empty" }],
    };
    render(shell());
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      screen.queryByRole("navigation", { name: "flare_home_social_links" }),
    ).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByText("The author")).toBeNull();
  });

  it("keeps meaningful social names and trims whitespace without emitting blank links", () => {
    probe.config = {
      ...probe.config,
      social: [
        {
          platform: "custom",
          label: "My site",
          url: " https://example.test/profile ",
        },
        { platform: "custom", label: "Empty", url: "  " },
      ],
    };
    render(shell());
    const social = screen.getByRole("navigation", {
      name: "flare_home_social_links",
    });
    const links = within(social).getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("aria-label")).toBe("My site");
    expect(links[0].getAttribute("href")).toBe("https://example.test/profile");
  });

  it.each([
    "/search",
    "/profile",
    "/login",
    "/register",
    "/forgot-password",
    "/reset-link",
    "/reset-password",
    "/verify-email",
    "/unsubscribe",
    "/submit-friend-link",
    "/friend-links/submit",
  ])("keeps %s focused with its own heading and no home content", (pathname) => {
    probe.location = { pathname, href: pathname };
    const view = render(
      shell({ children: createElement("h1", null, "Focused page") }),
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      screen.queryByRole("link", { name: "flare_home_continue" }),
    ).toBeNull();
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(
      view.container.querySelector('[data-flare-focused="true"]'),
    ).not.toBeNull();
  });

  it("keeps the post reading lane and navigation collection uncluttered", () => {
    probe.location = {
      pathname: "/post/a-long-title",
      href: "/post/a-long-title",
    };
    const view = render(
      shell({ children: createElement("h1", null, "Post title") }),
    );
    expect(
      view.container.querySelector('[data-reading="true"]'),
    ).not.toBeNull();
    const discovery = screen.getByRole("complementary", {
      name: "Index widgets",
    });
    expect(discovery.closest(".flare-inner-after")).not.toBeNull();
    expect(
      screen.getByRole("main").compareDocumentPosition(discovery) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    probe.location = { pathname: "/navigation", href: "/navigation" };
    view.rerender(shell());
    expect(screen.queryByRole("complementary")).toBeNull();
  });
});

describe("Flare public mobile navigation focus", () => {
  it("focuses the first link and returns to the opener on Escape", () => {
    render(shell());
    const { trigger, menu } = openMenu();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(
      within(menu).getByRole("link", { name: "Home" }),
    );
    fireEvent.keyDown(document.activeElement ?? window, { key: "Escape" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it("closes on outside pointer/focus while keeping the new outside focus", () => {
    render(
      createElement(
        "div",
        null,
        shell(),
        createElement("button", null, "Outside"),
      ),
    );
    const outside = screen.getByRole("button", { name: "Outside" });
    let menu = openMenu();
    fireEvent.pointerDown(outside);
    expect(menu.trigger.getAttribute("aria-expanded")).toBe("false");
    menu = openMenu();
    act(() => outside.focus());
    expect(menu.trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(outside);
  });

  it("closes when only search/hash changes and removes the focused menu safely", () => {
    const view = render(shell());
    const { trigger } = openMenu();
    probe.location = { pathname: "/", href: "/?page=2#flare-main" };
    view.rerender(shell());
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it("closes the menu even when its current-page link is selected", () => {
    render(shell());
    const { menu, trigger } = openMenu();
    fireEvent.click(within(menu).getByRole("link", { name: "Home" }));
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it.each([
    true,
    false,
  ])("moves focus to a visible desktop destination on resize (hasNav=%s)", (hasNav) => {
    const view = render(shell({ navOptions: hasNav ? navOptions : [] }));
    const { trigger } = openMenu();
    vi.stubGlobal("innerWidth", 1440);
    fireEvent(window, new Event("resize"));
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    const target = hasNav
      ? view.container.querySelector(".flare-nav-desktop a")
      : view.container.querySelector(".flare-nav-brand");
    expect(document.activeElement).toBe(target);
  });

  it("lets the nested language menu consume Escape before the navigation menu", () => {
    render(shell());
    const { trigger } = openMenu();
    fireEvent.click(
      screen.getByRole("button", { name: "common_switch_language" }),
    );
    fireEvent.keyDown(screen.getByRole("menuitemradio", { name: "English" }), {
      key: "Escape",
    });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "common_switch_language" }),
    );
  });

  it.each([
    undefined,
    { name: "Owner", image: null, role: "admin" },
  ])("preserves guest/member menu actions (%j)", (user) => {
    render(shell({ user }));
    const { menu } = openMenu();
    expect(
      within(menu).getByRole("link", {
        name: user ? "profile_title" : "nav_login",
      }),
    ).toBeDefined();
    expect(
      within(menu).queryByRole("button", { name: "profile_logout" }) !== null,
    ).toBe(Boolean(user));
  });
});

describe("Flare continuous navigation and Moments lane", () => {
  it("changes only the navigation dimensions after scrolling", () => {
    render(shell());
    const header = document.querySelector("header.flare-nav") as HTMLElement;
    const plate = header.firstElementChild;
    const initialClass = plate?.className;
    const initialText = header.innerHTML;
    expect(plate?.classList.contains("flare-nav-plate")).toBe(true);
    expect(header.style.width).toBe("100%");
    vi.stubGlobal("scrollY", 1000);
    fireEvent.scroll(window);
    expect(header.dataset.onBanner).toBe("false");
    expect(header.style.width).toBe("calc(100% - 1rem)");
    expect(plate?.className).toBe(initialClass);
    expect(header.innerHTML).toBe(initialText);
  });

  it("places Moments and the bottom discovery widgets in one constrained lane", () => {
    probe.location = { pathname: "/moments", href: "/moments" };
    render(shell({ children: createElement("h1", null, "Moments") }));
    const lane = document.querySelector('[data-moments="true"]');
    expect(lane?.contains(screen.getByRole("main"))).toBe(true);
    expect(
      lane?.contains(
        screen.getByRole("complementary", { name: "Index widgets" }),
      ),
    ).toBe(true);
  });
});
