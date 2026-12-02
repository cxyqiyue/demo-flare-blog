import { describe, expect, it, vi } from "vitest";
import { type PurgeCdnOptions, purgeCdnCache } from "./purge-cdn-cache";

const options: PurgeCdnOptions = {
  zoneId: "example-zone",
  apiToken: "private-test-token",
  hosts: ["site.example.com", "cdn.example.com"],
};

describe("CDN purge production result checks", () => {
  it("requires a successful HTTP response and explicit Cloudflare confirmation", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ success: true, errors: [] }));
    await expect(purgeCdnCache(options, fetcher)).resolves.toEqual({
      success: true,
      hostCount: 2,
    });
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe(
      "https://api.cloudflare.com/client/v4/zones/example-zone/purge_cache",
    );
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      hosts: ["site.example.com", "cdn.example.com"],
    });
  });
  it("deduplicates configured hosts and omits empty optional CDN hosts", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ success: true, errors: [] }));
    await expect(
      purgeCdnCache(
        {
          ...options,
          hosts: ["site.example.com", " site.example.com ", undefined, ""],
        },
        fetcher,
      ),
    ).resolves.toEqual({ success: true, hostCount: 1 });
  });
  it.each([
    403, 429, 500,
  ])("fails on HTTP %s rather than reporting deployment success", async (status) => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ success: false, errors: [] }, { status }),
      );
    await expect(purgeCdnCache(options, fetcher)).rejects.toThrow(
      "HTTP " + status,
    );
  });
  it.each([
    { success: false, errors: [] },
    { success: true, errors: [{ code: 1000, message: "not accepted" }] },
    { success: true },
  ])("rejects unsuccessful or incomplete Cloudflare JSON: %j", async (payload) => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json(payload));
    await expect(purgeCdnCache(options, fetcher)).rejects.toThrow(
      "did not confirm success",
    );
  });
  it("fails on invalid JSON", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("not json"));
    await expect(purgeCdnCache(options, fetcher)).rejects.toThrow(
      "invalid JSON",
    );
  });
  it("reports network failure without exposing provider details or credentials", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("provider includes private-test-token"));
    await expect(purgeCdnCache(options, fetcher)).rejects.toThrow(
      "CDN purge network request failed.",
    );
    await expect(purgeCdnCache(options, fetcher)).rejects.not.toThrow(
      "private-test-token",
    );
  });
  it.each([
    { ...options, zoneId: undefined },
    { ...options, apiToken: undefined },
    { ...options, hosts: [] },
  ])("rejects missing configuration before any network mutation", async (config) => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(purgeCdnCache(config, fetcher)).rejects.toThrow(
      "requires a zone",
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
});
