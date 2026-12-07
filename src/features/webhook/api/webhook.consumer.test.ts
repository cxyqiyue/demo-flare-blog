import { afterEach, describe, expect, it, vi } from "vitest";
import { sendWebhookRequest } from "@/features/webhook/api/webhook.consumer";

vi.mock("@/lib/env/server.env", () => ({
  serverEnv: () => ({ LOCALE: "en" }),
}));

describe("sendWebhookRequest", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("delivers Telegram messages without using a legacy endpoint URL", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await sendWebhookRequest(
      { env: {} as Env },
      {
        endpointId: "telegram-endpoint",
        type: "telegram",
        url: "https://legacy.example.com/webhook",
        botToken: "123:abc",
        chatId: "-10042",
        event: {
          type: "cloudflare.usage_alert",
          data: {
            subject: "Usage warning",
            message: "Usage is near the limit",
            html: "<p>Usage is near the limit</p>",
          },
        },
      },
      "message-1",
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.telegram.org/bot123:abc/sendMessage");
    expect(request.method).toBe("POST");
    expect(JSON.parse(request.body as string)).toMatchObject({
      chat_id: "-10042",
      text: "Usage warning\nUsage is near the limit",
    });
  });

  it.each([
    { kind: "http", expected: "HTTP_ERROR (status=503)" },
    { kind: "provider", expected: "PROVIDER_REJECTED (status=200, code=400)" },
    { kind: "transport", expected: "Webhook transport failed" },
  ])("hides secrets from $kind failure diagnostics", async ({
    kind,
    expected,
  }) => {
    const sensitive = "SECRET_URL_TOKEN secret-signing-key secret-chat-id";
    const fetchMock = vi.fn();
    if (kind === "transport") {
      fetchMock.mockRejectedValue(
        new Error(`Failed https://example.test/${sensitive}`),
      );
    } else {
      fetchMock.mockResolvedValue(
        new Response(
          kind === "provider"
            ? JSON.stringify({
                ok: false,
                error_code: 400,
                description: sensitive,
              })
            : sensitive,
          { status: kind === "provider" ? 200 : 503, statusText: sensitive },
        ),
      );
    }
    vi.stubGlobal("fetch", fetchMock);
    const result = sendWebhookRequest(
      { env: {} as Env },
      {
        endpointId: "telegram-endpoint",
        type: "telegram",
        url: "",
        botToken: "SECRET_URL_TOKEN",
        chatId: "secret-chat-id",
        secret: "secret-signing-key",
        event: {
          type: "cloudflare.usage_alert",
          data: {
            subject: "Usage warning",
            message: "Quota warning",
            html: "<p>Quota</p>",
          },
        },
      },
      "message-failed",
    );
    await expect(result).rejects.toThrow(expected);
    await expect(result).rejects.not.toThrow(
      /SECRET_URL_TOKEN|secret-signing-key|secret-chat-id/,
    );
  });
});
