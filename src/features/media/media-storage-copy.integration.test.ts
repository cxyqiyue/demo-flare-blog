import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { copyObject } from "./data/media.storage";

/** Uses the real local Miniflare R2 binding; no production R2 calls. */
describe("R2 conditional media copy", () => {
  it("does not replace an untracked existing destination or mutate the source", async () => {
    const prefix = `copy-${crypto.randomUUID()}`;
    const source = `${prefix}/source`,
      target = `${prefix}/target`;
    await env.R2.put(source, "original");
    await env.R2.put(target, "unrelated destination");
    expect(await copyObject(env, source, target)).toBe(false);
    expect(await (await env.R2.get(source))?.text()).toBe("original");
    expect(await (await env.R2.get(target))?.text()).toBe(
      "unrelated destination",
    );
  });
  it("preserves source, metadata and body when creating an absent destination", async () => {
    const prefix = `copy-${crypto.randomUUID()}`;
    const source = `${prefix}/source`,
      target = `${prefix}/target`;
    await env.R2.put(source, "original", {
      httpMetadata: { contentType: "image/png", cacheControl: "max-age=30" },
      customMetadata: { owner: "test" },
    });
    expect(await copyObject(env, source, target)).toBe(true);
    const copied = await env.R2.get(target);
    expect(await copied?.text()).toBe("original");
    expect(copied?.httpMetadata).toMatchObject({
      contentType: "image/png",
      cacheControl: "max-age=30",
    });
    expect(copied?.customMetadata).toEqual({ owner: "test" });
    expect(await (await env.R2.get(source))?.text()).toBe("original");
  });
  it("returns false for a missing source", async () => {
    expect(
      await copyObject(env, `missing-${crypto.randomUUID()}`, "unused-target"),
    ).toBe(false);
  });
  it("passes the wildcard non-overwrite condition and treats R2 null as failure", async () => {
    const body = new ReadableStream<Uint8Array>();
    const httpMetadata = { contentType: "image/png" },
      customMetadata = { owner: "test" };
    const put = vi.fn().mockResolvedValue(null);
    const get = vi
      .fn()
      .mockResolvedValue({ body, httpMetadata, customMetadata });
    const fakeEnv = { R2: { get, put } } as unknown as Env;
    expect(await copyObject(fakeEnv, "source", "target")).toBe(false);
    expect(put).toHaveBeenCalledWith("target", body, {
      onlyIf: { etagDoesNotMatch: "*" },
      httpMetadata,
      customMetadata,
    });
  });
});
