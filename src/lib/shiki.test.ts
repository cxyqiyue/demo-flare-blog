import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createHighlighterCore: vi.fn(),
  codeToHtml: vi.fn(),
}));
vi.mock("shiki/core", () => ({
  createHighlighterCore: mocks.createHighlighterCore,
}));
vi.mock("shiki/engine/javascript", () => ({
  createJavaScriptRegexEngine: () => ({}),
}));
vi.mock("shiki/themes/vitesse-dark.mjs", () => ({ default: {} }));
vi.mock("shiki/themes/vitesse-light.mjs", () => ({
  default: { name: "vitesse-light" },
}));
vi.mock("shiki/themes/github-light-high-contrast.mjs", () => ({
  default: { name: "github-light-high-contrast" },
}));

const code = "</code><img src=x onerror=\"attack()\"> & 'quoted'";
const escaped =
  "<pre><code>&lt;/code&gt;&lt;img src=x onerror=&quot;attack()&quot;&gt; &amp; &#39;quoted&#39;</code></pre>";

describe("syntax highlighting failure safety", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    mocks.createHighlighterCore.mockReset().mockResolvedValue({
      getLoadedLanguages: () => ["text"],
      codeToHtml: mocks.codeToHtml,
    });
    mocks.codeToHtml.mockReset();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("escapes raw code when codeToHtml fails", async () => {
    mocks.codeToHtml.mockImplementation(() => {
      throw new Error("highlight failed");
    });
    const { highlight } = await import("./shiki");
    expect(await highlight(code, "text")).toBe(escaped);
  });

  it("also returns safe code when highlighter initialization fails", async () => {
    mocks.createHighlighterCore.mockRejectedValue(new Error("engine failed"));
    const { highlight } = await import("./shiki");
    expect(await highlight(code, "text")).toBe(escaped);
  });

  it.each([
    false,
    true,
  ])("loads the matching light palette with Flare=%s", async (flare) => {
    vi.stubGlobal("__THEME_NAME__", flare ? "flare" : "default");
    mocks.codeToHtml.mockReturnValue("<pre><code>safe</code></pre>");
    const { highlight } = await import("./shiki");
    await highlight("safe", "text");
    const light = "github-light-high-contrast";
    expect(mocks.createHighlighterCore).toHaveBeenCalledWith(
      expect.objectContaining({
        themes: expect.arrayContaining([
          expect.objectContaining({ name: light }),
        ]),
      }),
    );
    expect(mocks.codeToHtml).toHaveBeenCalledWith(
      "safe",
      expect.objectContaining({ themes: { light, dark: "vitesse-dark" } }),
    );
  });

  it("preserves successful trusted highlighter output", async () => {
    const html = "<pre class=shiki><code>safe</code></pre>";
    mocks.codeToHtml.mockReturnValue(html);
    const { highlight } = await import("./shiki");
    expect(await highlight("safe", "unknown-language")).toBe(html);
    expect(mocks.codeToHtml).toHaveBeenCalledWith(
      "safe",
      expect.objectContaining({ lang: "text" }),
    );
  });
});
