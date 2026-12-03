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
vi.mock("shiki/themes/vitesse-light.mjs", () => ({ default: {} }));

const code = "</code><img src=x onerror=\"attack()\"> & 'quoted'";
const escaped =
  "<pre><code>&lt;/code&gt;&lt;img src=x onerror=&quot;attack()&quot;&gt; &amp; &#39;quoted&#39;</code></pre>";

describe("syntax highlighting failure safety", () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.createHighlighterCore.mockReset().mockResolvedValue({
      getLoadedLanguages: () => ["text"],
      codeToHtml: mocks.codeToHtml,
    });
    mocks.codeToHtml.mockReset();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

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
