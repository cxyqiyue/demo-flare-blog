// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/paraglide/messages", () => ({
  m: new Proxy({}, { get: (_, key) => () => String(key) }),
}));

import { CodeBlock as DefaultCodeBlock } from "./default/components/content/code-block";
import { CodeBlock as FuwariCodeBlock } from "./fuwari/components/content/code-block";

afterEach(cleanup);

for (const [theme, CodeBlock] of [
  ["default", DefaultCodeBlock],
  ["fuwari", FuwariCodeBlock],
] as const) {
  describe(`${theme} code block fallback`, () => {
    it.each([
      undefined,
      "",
    ])("renders code as exact text when highlighting is %s", (highlightedHtml) => {
      const code =
        'before\n</code></pre><img src=x onerror="alert(1)"><script>alert(2)</script>\n& <tag>';
      const { container } = render(
        createElement(CodeBlock, { code, language: "html", highlightedHtml }),
      );
      const pre = container.querySelector("pre");
      expect(pre?.textContent).toBe(code);
      expect(pre?.querySelector("code")?.textContent).toBe(code);
      expect(container.querySelector("img, script, tag")).toBeNull();
      expect(pre?.parentElement?.className).toContain("[&>pre]");
    });

    it("retains highlighted markup directly beneath its pre styling container", () => {
      const highlightedHtml =
        '<pre class="shiki"><code><span style="color: red">const value = 1</span></code></pre>';
      const { container } = render(
        createElement(CodeBlock, {
          code: "const value = 1",
          language: "ts",
          highlightedHtml,
        }),
      );
      const pre = container.querySelector("pre");
      expect(pre?.querySelector("span")?.textContent).toBe("const value = 1");
      expect(pre?.parentElement?.className).toContain("[&>pre]");
      expect(container.querySelectorAll("pre")).toHaveLength(1);
    });
  });
}
