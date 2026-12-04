import { randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { count, insert, save, search } from "@orama/orama";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNodeD1 } from "../../../../tests/node-d1";
import { createMyDb } from "./schema";

const mocks = vi.hoisted(() => ({ guardedKvPut: vi.fn() }));
vi.mock("@/features/cache/kv-write-guard", () => ({
  guardedKvPut: mocks.guardedKvPut,
}));

describe("search index native gzip persistence", () => {
  let database: ReturnType<typeof createNodeD1>;
  let values: Map<string, Uint8Array | string>;
  let env: Env;

  beforeEach(() => {
    vi.resetModules();
    database = createNodeD1();
    values = new Map();
    mocks.guardedKvPut
      .mockReset()
      .mockImplementation(async (_env, key, value) => {
        values.set(key, value);
        return true;
      });
    env = {
      DB: database.binding,
      KV: {
        get: async (key: string, type: string) => {
          const value = values.get(key);
          if (value === undefined) return null;
          return type === "json" && typeof value === "string"
            ? JSON.parse(value)
            : value;
        },
      },
    } as unknown as Env;
  });
  afterEach(() => database.close());

  it("persists and reloads an index larger than native stream high-water marks", async () => {
    const db = await createMyDb();
    for (let index = 0; index < 256; index++) {
      await insert(db, {
        id: String(index),
        generation: 1,
        slug: `post-${index}`,
        title: "backpressure probe",
        summary: randomBytes(2048).toString("hex"),
        content: "A real searchable document",
        tags: ["native"],
      });
    }
    const store = await import("./store");
    store.markOramaIndexRebuilt(db);
    await store.persistOramaDb(env, db);
    const compressed = values.get("search:index:v3");
    expect(compressed).toBeInstanceOf(Uint8Array);
    expect((compressed as Uint8Array).byteLength).toBeGreaterThan(100_000);
    expect(Array.from((compressed as Uint8Array).slice(0, 2))).toEqual([
      0x1f, 0x8b,
    ]);
    expect(JSON.parse(gunzipSync(compressed as Uint8Array).toString())).toEqual(
      {
        formatVersion: 4,
        index: save(db),
      },
    );

    // A fresh module must take the actual native decompression/load path.
    vi.resetModules();
    const coldStore = await import("./store");
    const reloaded = await coldStore.getOramaDb(env);
    expect(count(reloaded)).toBe(256);
    expect(coldStore.isOramaIndexCurrent(reloaded)).toBe(true);
    const result = await search(reloaded, {
      term: "backpressure",
      properties: ["title"],
      limit: 2,
    });
    expect(result.count).toBe(256);
    expect(result.hits[0].document.summary).toHaveLength(4096);
  }, 30_000);

  it("continues to load existing uncompressed JSON indexes", async () => {
    const db = await createMyDb();
    await insert(db, {
      id: "legacy",
      generation: 1,
      slug: "legacy",
      title: "legacy index",
      summary: "plain bytes",
      content: "compatible",
      tags: [],
    });
    values.set(
      "search:index:v3",
      new TextEncoder().encode(JSON.stringify(save(db))),
    );
    values.set("search:index:meta:v3", JSON.stringify({ version: "legacy" }));
    const { getOramaDb, isOramaIndexCurrent } = await import("./store");
    const reloaded = await getOramaDb(env);
    expect(isOramaIndexCurrent(reloaded)).toBe(false);
    expect(count(reloaded)).toBe(1);
    expect((await search(reloaded, { term: "legacy" })).hits[0].id).toBe(
      "legacy",
    );
  });
});
