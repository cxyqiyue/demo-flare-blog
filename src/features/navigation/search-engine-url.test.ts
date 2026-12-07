// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Messages } from "@/lib/i18n";
import { useNavigationPageState } from "./hooks/use-navigation-page-state";
import {
  createSearchEngineInputSchema,
  type NavigationPublicData,
  updateSearchEngineInputSchema,
} from "./navigation.schema";
import { buildSearchEngineUrl } from "./utils/search-engine-url";

const messages = new Proxy(
  {},
  { get: (_target, key) => () => String(key) },
) as Messages;
const unsafeTemplates = [
  "not-a-url{query}",
  "/search?q={query}",
  "//example.com?q={query}",
  "javascript:alert('{query}')",
  "data:text/html,{query}",
  "file:///{query}",
  "ftp://example.com/{query}",
  "https://[invalid?q={query}",
];
afterEach(() => vi.restoreAllMocks());

describe("search engine URL boundary", () => {
  it.each(
    unsafeTemplates,
  )("rejects %s in the real create/update schema and URL builder", (urlTemplate) => {
    const value = { name: "Engine", domain: "example.com", urlTemplate };
    expect(
      createSearchEngineInputSchema(messages).safeParse(value).success,
    ).toBe(false);
    expect(
      updateSearchEngineInputSchema(messages).safeParse({ id: 1, urlTemplate })
        .success,
    ).toBe(false);
    expect(buildSearchEngineUrl(urlTemplate, "test")).toBeNull();
  });
  it.each([
    "https",
    "http",
    "HTTPS",
  ])("accepts an absolute %s template and encodes every placeholder", (scheme) => {
    const template = `${scheme}://example.com/search?q={query}&again={query}`;
    expect(
      createSearchEngineInputSchema(messages).safeParse({
        name: "Engine",
        domain: "example.com",
        urlTemplate: template,
      }).success,
    ).toBe(true);
    const url = new URL(buildSearchEngineUrl(template, "a&b /?你好")!);
    expect(url.searchParams.get("q")).toBe("a&b /?你好");
    expect(url.searchParams.get("again")).toBe("a&b /?你好");
  });
  it("still rejects a template without the required placeholder", () => {
    expect(
      buildSearchEngineUrl("https://example.com/search", "test"),
    ).toBeNull();
  });
  it.each(
    unsafeTemplates,
  )("does not open the legacy stored template %s", (urlTemplate) => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const data: NavigationPublicData = {
      engines: [
        {
          id: 1,
          name: "Legacy",
          domain: "example.com",
          urlTemplate,
          iconUrl: null,
          enabled: true,
          isDefault: true,
          sortOrder: 0,
        },
      ],
      folders: [],
      bookmarks: [],
    };
    const { result } = renderHook(() => useNavigationPageState(data, 10));
    act(() => result.current.setQuery("test"));
    act(() => result.current.submitSearch());
    expect(open).not.toHaveBeenCalled();
  });
  it("opens a valid stored template using the encoded query", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const data: NavigationPublicData = {
      engines: [
        {
          id: 1,
          name: "Valid",
          domain: "example.com",
          urlTemplate: "https://example.com/?q={query}",
          iconUrl: null,
          enabled: true,
          isDefault: true,
          sortOrder: 0,
        },
      ],
      folders: [],
      bookmarks: [],
    };
    const { result } = renderHook(() => useNavigationPageState(data, 10));
    act(() => result.current.setQuery("a&b"));
    act(() => result.current.submitSearch());
    expect(open).toHaveBeenCalledWith(
      "https://example.com/?q=a%26b",
      "_blank",
      "noopener,noreferrer",
    );
  });
});
