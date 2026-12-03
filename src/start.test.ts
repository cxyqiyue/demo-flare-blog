import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/middlewares", () => ({ errorLoggingMiddleware: {} }));

import { startInstance } from "./start";

describe("registered Server Function CSRF request middleware", () => {
  async function request(
    headers: HeadersInit,
    contentType = "application/x-www-form-urlencoded",
    handlerType = "serverFn",
  ) {
    const options = await startInstance.getOptions();
    const middleware = options.requestMiddleware?.[0];
    if (!middleware)
      throw new Error("Server Function request middleware is not registered");
    const next = vi.fn(async () => new Response("business side effect"));
    const server = middleware.options.server!;
    const requestHeaders = Object.fromEntries(
      Object.entries(
        headers instanceof Headers ? Object.fromEntries(headers) : headers,
      ).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    const response = await server({
      request: new Request("https://blog.example.com/_serverFn/test", {
        method: "POST",
        headers: { "Content-Type": contentType, ...requestHeaders },
        body: "",
      }),
      handlerType,
      next,
    } as unknown as Parameters<typeof server>[0]);
    return { response, next };
  }
  it.each([
    "application/x-www-form-urlencoded",
    "multipart/form-data; boundary=csrf-test",
  ])("blocks sibling-site form POSTs (%s) before the business handler", async (contentType) => {
    const { response, next } = await request(
      { Origin: "https://evil.example.com", "Sec-Fetch-Site": "same-site" },
      contentType,
    );
    expect((response as Response).status).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });
  it("blocks a foreign Origin without Fetch Metadata and rejects missing origin information", async () => {
    const headersList: HeadersInit[] = [
      { Origin: "https://evil.example.com" },
      {},
    ];
    for (const headers of headersList) {
      const { response, next } = await request(headers);
      expect((response as Response).status).toBe(403);
      expect(next).not.toHaveBeenCalled();
    }
  });
  const sameOriginHeaders: HeadersInit[] = [
    { Origin: "https://blog.example.com" },
    { "Sec-Fetch-Site": "same-origin" },
    { Referer: "https://blog.example.com/profile" },
  ];
  it.each(
    sameOriginHeaders,
  )("allows same-origin browser requests: %j", async (headers: HeadersInit) => {
    const { next } = await request(headers);
    expect(next).toHaveBeenCalledTimes(1);
  });
  it("does not change non-Server-Function request handling", async () => {
    const { next } = await request({}, "application/json", "router");
    expect(next).toHaveBeenCalledTimes(1);
  });
});
