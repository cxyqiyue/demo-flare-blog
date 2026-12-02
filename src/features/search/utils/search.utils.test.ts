import { describe, expect, it } from "vitest";
import { buildSnippet } from "./search.utils";

describe("buildSnippet HTML safety", () => {
  const payload = '<img src=x onerror="alert(1)"> & text';

  it("escapes source when there are no active search terms", () => {
    expect(buildSnippet({ text: payload, terms: [], fallbackTerm: "" })).toBe(
      "&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; text",
    );
  });

  it("escapes source when no search term matches", () => {
    expect(
      buildSnippet({ text: payload, terms: [], fallbackTerm: "absent" }),
    ).toBe("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; text");
  });

  it("keeps highlighted matches while escaping surrounding HTML", () => {
    expect(
      buildSnippet({
        text: payload,
        terms: [],
        fallbackTerm: "img",
      }),
    ).toBe(
      "&lt;<mark>img</mark> src=x onerror=&quot;alert(1)&quot;&gt; &amp; text",
    );
  });

  it("escapes a sliced payload before returning it", () => {
    expect(
      buildSnippet({
        text: payload,
        terms: [],
        fallbackTerm: "absent",
        options: { snippetSlice: 4 },
      }),
    ).toBe("&lt;img");
  });
});
