// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { act, createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, useTheme } from "./theme-provider";

vi.mock("@tanstack/react-start", () => ({
  createIsomorphicFn: () => {
    const chain = {
      server: () => chain,
      client: (fn: () => unknown) => fn,
    };
    return chain;
  },
  createClientOnlyFn: (fn: (...args: unknown[]) => unknown) => fn,
}));
vi.mock("@tanstack/react-router", () => ({ ScriptOnce: () => null }));

function ThemeProbe() {
  const { userTheme, appTheme, setTheme } = useTheme();
  return createElement(
    "button",
    {
      type: "button",
      onClick: () => setTheme("dark"),
    },
    userTheme + ":" + appTheme,
  );
}

function renderTheme() {
  return render(createElement(ThemeProvider, null, createElement(ThemeProbe)));
}

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.documentElement.className = "";
});

describe("ThemeProvider storage failures", () => {
  it.each([
    "light",
    "dark",
    "system",
  ])("hydrates stored %s on a dark system without replacing markup", async (stored) => {
    vi.stubGlobal("localStorage", { getItem: () => stored, setItem: vi.fn() });
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    const tree = createElement(ThemeProvider, null, createElement(ThemeProbe));
    const container = document.createElement("div");
    container.innerHTML = renderToString(tree);
    document.body.appendChild(container);
    const button = container.querySelector("button");
    expect(button?.textContent).toBe("system:light");
    const recoverable = vi.fn();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => {
        root = hydrateRoot(container, tree, {
          onRecoverableError: recoverable,
        });
      });
      expect(container.querySelector("button")).toBe(button);
      expect(recoverable).not.toHaveBeenCalled();
      expect(button?.textContent).toBe(
        `${stored}:${stored === "system" ? "dark" : stored}`,
      );
    } finally {
      if (root) await act(async () => root?.unmount());
      container.remove();
    }
  });
  it("falls back to system and still applies theme changes when reads and writes fail", () => {
    vi.stubGlobal("localStorage", {
      getItem: vi.fn(() => {
        throw new DOMException("Blocked", "SecurityError");
      }),
      setItem: vi.fn(() => {
        throw new DOMException("Full", "QuotaExceededError");
      }),
    });
    renderTheme();
    expect(screen.getByRole("button").textContent).toBe("system:light");

    fireEvent.click(screen.getByRole("button"));

    expect(screen.getByRole("button").textContent).toBe("dark:dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("survives a localStorage property getter that throws", () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    renderTheme();
    expect(screen.getByRole("button").textContent).toBe("system:light");
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").textContent).toBe("dark:dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("keeps stored preferences and persistence working when storage is available", () => {
    const storage = { getItem: vi.fn(() => "light"), setItem: vi.fn() };
    vi.stubGlobal("localStorage", storage);
    renderTheme();
    expect(screen.getByRole("button").textContent).toBe("light:light");
    fireEvent.click(screen.getByRole("button"));
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith("ui-theme", "dark");
    expect(screen.getByRole("button").textContent).toBe("dark:dark");
  });
});
