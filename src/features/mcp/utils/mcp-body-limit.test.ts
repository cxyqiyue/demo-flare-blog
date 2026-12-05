import { describe, expect, it } from "vitest";
import { boundMcpRequestBody } from "./mcp-body-limit";

function request(body: string, contentLength?: string) {
  return new Request("https://blog.example/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(contentLength ? { "Content-Length": contentLength } : {}),
    },
    body,
  });
}

describe("MCP body admission limit", () => {
  it("bounds actual bytes even when Content-Length is missing", async () => {
    await expect(
      boundMcpRequestBody(request("12345"), 4),
    ).rejects.toMatchObject({ status: 413 });
  });
  it("does not trust an understated Content-Length", async () => {
    await expect(
      boundMcpRequestBody(request("12345", "1"), 4),
    ).rejects.toMatchObject({ status: 413 });
  });
  it("rejects an oversized declared body before parsing", async () => {
    await expect(
      boundMcpRequestBody(request("1", "5"), 4),
    ).rejects.toMatchObject({ status: 413 });
  });
  it("counts UTF-8 bytes and preserves an admitted request", async () => {
    const result = await boundMcpRequestBody(request("鱼", "1"), 3);
    expect(await result.text()).toBe("鱼");
    expect(result.headers.get("Content-Length")).toBe("3");
    expect(result.headers.get("Content-Type")).toBe("application/json");
    expect(result.method).toBe("POST");
  });
  it("does not add a body to requests that have none", async () => {
    const original = new Request("https://blog.example/mcp");
    expect(await boundMcpRequestBody(original)).toBe(original);
  });
});
