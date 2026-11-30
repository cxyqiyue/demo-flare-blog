import { describe, expect, it } from "vitest";
import { serializeKey } from "@/features/cache/cache.utils";
import { PAGEVIEW_CACHE_KEYS } from "./pageview.schema";

describe("PAGEVIEW_CACHE_KEYS", () => {
  it("distinguishes slug combinations that contain the cache delimiter", () => {
    const left = serializeKey(PAGEVIEW_CACHE_KEYS.viewCounts(["a:b", "c"]));
    const right = serializeKey(PAGEVIEW_CACHE_KEYS.viewCounts(["a", "b:c"]));

    expect(left).not.toBe(right);
  });
});
