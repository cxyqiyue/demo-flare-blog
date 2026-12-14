// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  theme: "flare",
  locale: "en",
  english: [
    "# Human automation guide",
    "",
    "## Choose one mode",
    "",
    "Use the human guide before reading OpenAPI JSON.",
    "",
    "### Connect safely",
    "",
    "Keep `Authorization: Bearer <key>` in your credential store.",
    "",
    "```http",
    "Authorization: Bearer <local-credential>",
    "```",
    "",
    "| Task | Scope |",
    "| --- | --- |",
    "| Read Posts | `posts:read` |",
    "",
    '<script data-guide-unsafe="script">alert("unsafe")</script>',
    '<img src="unsafe-image" onerror="alert(1)">',
    "",
    "## Review approvals",
    "",
    "A connection cannot approve its own writes.",
  ].join("\n"),
  chinese:
    "# 人类操作指南\n\n## 选择一种模式\n\n### 安全连接\n\n仅用于 Post 自动化。",
}));
vi.mock("@/lib/theme-mode", () => ({
  get isFlare() {
    return state.theme === "flare";
  },
  get isFuwari() {
    return state.theme === "fuwari";
  },
}));
vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_target, key) => () => String(key) }),
}));
vi.mock("@/paraglide/runtime", () => ({ getLocale: () => state.locale }));
vi.mock("../../../docs/agent-api.md?raw", () => ({ default: state.english }));
vi.mock("../../../docs/agent-skill.md?raw", () => ({ default: state.chinese }));
// Keep the real MarkdownContent/parser and DOM effects; do not load Shiki's large grammar bundle.
vi.mock("@/lib/shiki", () => ({ highlight: vi.fn(async () => "") }));

import { AgentGuide } from "./agent-guide";

async function renderGuide() {
  const root = createRootRoute({ component: Outlet });
  const guide = createRoute({
    getParentRoute: () => root,
    path: "/admin/agent-guide",
    component: AgentGuide,
  });
  const settings = createRoute({
    getParentRoute: () => root,
    path: "/admin/settings",
    validateSearch: (search: Record<string, unknown>) => ({
      section: typeof search.section === "string" ? search.section : undefined,
    }),
    component: () => createElement("p", null, "Settings destination"),
  });
  const connections = createRoute({
    getParentRoute: () => root,
    path: "/admin/connections",
    component: () => createElement("p", null, "Connections destination"),
  });
  const router = createRouter({
    routeTree: root.addChildren([guide, settings, connections]),
    history: createMemoryHistory({ initialEntries: ["/admin/agent-guide"] }),
  });
  const view = render(createElement(RouterProvider, { router }));
  await screen.findByRole("heading", { name: "connections_guide_title" });
  return { ...view, router };
}

beforeEach(() => {
  state.theme = "flare";
  state.locale = "en";
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe.each([
  "flare",
  "default",
  "fuwari",
])("%s Agent guide rendering", (theme) => {
  beforeEach(() => {
    state.theme = theme;
  });

  it("keeps the active theme's reading contract and real Markdown semantics", async () => {
    const { container } = await renderGuide();
    const body = container.querySelector("article .about-md");
    const section = container.querySelector("section");
    expect(body).not.toBeNull();
    expect(body?.querySelector("h2#choose-one-mode")?.textContent).toBe(
      "Choose one mode",
    );
    expect(body?.querySelector("h3#connect-safely")?.textContent).toBe(
      "Connect safely",
    );
    expect(body?.querySelector("table th")?.textContent).toBe("Task");
    expect(body?.querySelector("pre code")?.textContent).toContain(
      "Authorization: Bearer <local-credential>",
    );
    expect(
      Array.from(body?.querySelectorAll("code") ?? []).some(
        (code) => code.textContent === "Authorization: Bearer <key>",
      ),
    ).toBe(true);

    if (theme === "flare") {
      expect(body?.classList.contains("flare-md")).toBe(true);
      expect(body?.classList.contains("prose")).toBe(false);
      expect(container.querySelector("article.flare-surface")).not.toBeNull();
      expect(section?.classList.contains("max-w-6xl")).toBe(true);
      expect(screen.getByRole("navigation", { name: "post_toc" })).toBeTruthy();
    } else {
      expect(body?.classList.contains("prose")).toBe(true);
      expect(body?.classList.contains("dark:prose-invert")).toBe(true);
      expect(body?.classList.contains("flare-md")).toBe(false);
      expect(body?.classList.contains("[&_pre]:overflow-x-auto")).toBe(true);
      expect(body?.classList.contains("[&_table]:overflow-x-auto")).toBe(true);
      expect(container.querySelector(".flare-surface, aside")).toBeNull();
      expect(section?.classList.contains("max-w-4xl")).toBe(true);
      expect(section?.classList.contains("bg-card")).toBe(true);
    }
  });

  it("keeps raw HTML inert without corrupting literal credential examples", async () => {
    const { container } = await renderGuide();
    const body = container.querySelector("article .about-md");
    expect(body?.querySelector("script, img, [onerror]")).toBeNull();
    expect(body?.textContent).toContain(
      '<script data-guide-unsafe="script">alert("unsafe")</script>',
    );
    expect(body?.textContent).toContain(
      '<img src="unsafe-image" onerror="alert(1)">',
    );
    expect(body?.textContent).not.toContain("AGENT_GUIDE_CODE_");
  });

  it("builds a collapsible TOC whose links resolve to rendered h2/h3 headings", async () => {
    const { container } = await renderGuide();
    const disclosure = container.querySelector("details");
    expect(disclosure).not.toBeNull();
    const links = within(disclosure as HTMLElement).getAllByRole("link", {
      hidden: true,
    });
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "#choose-one-mode",
      "#connect-safely",
      "#review-approvals",
    ]);
    for (const link of links) {
      const target = container.querySelector(
        `article ${link.getAttribute("href")}`,
      );
      expect(target?.textContent).toBe(link.textContent);
    }
    expect(disclosure?.classList.contains("xl:hidden")).toBe(theme === "flare");
  });

  it("navigates through the typed settings Link with the agent-skill search value", async () => {
    const { router } = await renderGuide();
    const link = screen.getByRole("link", {
      name: "automation_settings_skill_title",
    });
    expect(link.getAttribute("href")).toBe(
      "/admin/settings?section=agent-skill",
    );
    fireEvent.click(link);
    await screen.findByText("Settings destination");
    expect(router.state.location.pathname).toBe("/admin/settings");
    expect(router.state.location.search).toEqual({ section: "agent-skill" });
  });

  it("navigates to connections separately from the machine-readable OpenAPI document", async () => {
    const { router } = await renderGuide();
    const spec = screen.getByRole("link", { name: "OpenAPI JSON" });
    expect(spec.getAttribute("href")).toBe("/api/v1/spec");
    expect(spec.getAttribute("target")).toBe("_blank");
    expect(spec.getAttribute("rel")).toBe("noreferrer");
    const connections = screen.getByRole("link", { name: "connections_title" });
    expect(connections.getAttribute("href")).toBe("/admin/connections");
    fireEvent.click(connections);
    await screen.findByText("Connections destination");
    expect(router.state.location.pathname).toBe("/admin/connections");
  });

  it("renders the localized human guide and localized heading anchors", async () => {
    state.locale = "zh";
    const { container } = await renderGuide();
    expect(screen.getByRole("heading", { name: "人类操作指南" })).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: "Human automation guide" }),
    ).toBeNull();
    await waitFor(() => {
      expect(
        container.querySelector('details a[href="#选择一种模式"]')?.textContent,
      ).toBe("选择一种模式");
      expect(
        container.querySelector('details a[href="#安全连接"]')?.textContent,
      ).toBe("安全连接");
    });
  });
});
