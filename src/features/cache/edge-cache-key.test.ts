import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { serializeKey } from "./cache.utils";
import { getJson, getVersionedJson } from "./edge-cache.service";
import type { CacheKey } from "./types";

const versions = vi.hoisted(() => ({ getVersion: vi.fn(async () => "v1") }));
vi.mock("./cache.service", () => versions);

const schema = z.object({ value: z.string() });
let cached: Map<string, Response>;
let background: Promise<unknown>[];
let requested: string[];
const context = () => ({
  env: {} as Env,
  executionCtx: {
    waitUntil: (task: Promise<unknown>) => background.push(task),
  } as unknown as ExecutionContext,
});
const cacheUrl = (request: Request) => {
  const url = new URL(request.url);
  url.hash = ""; // Cache API ignores fragments, unlike a plain Map of Request.url.
  return url.href;
};
beforeEach(() => {
  cached = new Map();
  background = [];
  requested = [];
  versions.getVersion.mockReset().mockResolvedValue("v1");
  vi.stubGlobal("caches", {
    default: {
      match: async (request: Request) => {
        requested.push(request.url);
        return cached.get(cacheUrl(request))?.clone();
      },
      put: async (request: Request, response: Response) => {
        cached.set(cacheUrl(request), response.clone());
      },
    },
  });
});
afterEach(async () => {
  await Promise.all(background);
  vi.unstubAllGlobals();
});

const distinctKeys: Array<{ name: string; left: CacheKey; right: CacheKey }> = [
  { name: "fragment", left: ["post", "foo"], right: ["post", "foo#x"] },
  { name: "query", left: "foo?x=1", right: "foo%3Fx=1" },
  { name: "dot path", left: ["post", "a/../foo"], right: ["post", "foo"] },
  { name: "slash", left: "a/b", right: "a%2Fb" },
  { name: "backslash", left: "a\\b", right: "a/b" },
  { name: "control", left: "foo\tbar\n", right: "foobar" },
  { name: "percent dot", left: "a/%2e%2e/foo", right: "foo" },
  { name: "colon boundary", left: ["a:b", "c"], right: ["a", "b:c"] },
  { name: "string and array", left: "a:b", right: ["a", "b"] },
  { name: "empty array", left: [], right: [""] },
  { name: "null and undefined", left: [null], right: [undefined] },
  { name: "null and underscore", left: [null], right: ["_"] },
  { name: "number and string", left: [1], right: ["1"] },
  { name: "boolean and string", left: [true], right: ["true"] },
  { name: "negative zero", left: [-0], right: [0] },
  {
    name: "non-finite number",
    left: [Number.NaN],
    right: [Number.POSITIVE_INFINITY],
  },
  { name: "unicode", left: "鱼🍚", right: "鱼🍜" },
  { name: "unpaired surrogate", left: "\ud800", right: "\ufffd" },
];

describe("Edge-only cache key identity", () => {
  it.each(distinctKeys)("keeps $name keys distinct through Cache API", async ({
    left,
    right,
  }) => {
    const first = vi.fn(async () => ({ value: "left" }));
    const second = vi.fn(async () => ({ value: "right" }));
    expect(await getJson(context(), left, schema, first)).toEqual({
      value: "left",
    });
    await Promise.all(background);
    expect(await getJson(context(), right, schema, second)).toEqual({
      value: "right",
    });
    await Promise.all(background);
    expect(await getJson(context(), left, schema, first)).toEqual({
      value: "left",
    });
    expect(await getJson(context(), right, schema, second)).toEqual({
      value: "right",
    });
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
    expect(cached.size).toBe(2);
    for (const value of requested) {
      const url = new URL(value);
      expect(url.search).toBe("");
      expect(url.hash).toBe("");
      expect(url.pathname.split("/")).toHaveLength(3);
    }
  });

  it("keeps the shared KV serialization and generation lookup contract", async () => {
    expect(serializeKey(["version", "posts:detail", null, undefined])).toBe(
      "version:posts:detail:_:_",
    );
    const ctx = context();
    const fetcher = vi.fn(async () => ({ value: "fresh" }));
    const key = (version: string) => [version, "post", "foo#x"] as const;
    await getVersionedJson(ctx, "posts:detail", key, schema, fetcher);
    await Promise.all(background);
    await getVersionedJson(ctx, "posts:detail", key, schema, fetcher);
    expect(versions.getVersion).toHaveBeenCalledWith(ctx, "posts:detail");
    expect(fetcher).toHaveBeenCalledOnce();
    versions.getVersion.mockResolvedValue("v2");
    await getVersionedJson(ctx, "posts:detail", key, schema, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
