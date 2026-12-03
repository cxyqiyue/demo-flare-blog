import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { APICallError } from "ai";
import { generateText, InvalidResponseDataError, Output } from "ai";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { z } from "zod";

const mocks = vi.hoisted(() => ({ config: vi.fn(), workersAI: vi.fn() }));
vi.mock("@/features/config/service/config.service", () => ({
  getSystemConfig: mocks.config,
}));
vi.mock("@/features/import-export/utils/markdown-parser", () => ({
  markdownToJsonContent: vi.fn(),
}));
vi.mock("workers-ai-provider", () => ({ createWorkersAI: mocks.workersAI }));

import { moderateComment, summarizeText, testAiConnection } from "./ai.service";
import { createClaudeLanguageModel } from "./claude-language-model";

type CapturedRequest = {
  path: string;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
};
let server: Server;
let baseURL: string;
let captured: CapturedRequest[] = [];
let status = 200;
let payload: unknown;
let rawPayload: string | undefined;
const context = {
  env: {},
  db: {},
  executionCtx: { waitUntil: vi.fn() },
} as unknown as DbContext & { executionCtx: ExecutionContext };
const nativeResponse = (text: string) => ({
  id: "msg_native",
  model: "claude-test",
  content: [{ type: "text", text }],
  stop_reason: "end_turn",
  usage: {
    input_tokens: 10,
    output_tokens: 3,
    cache_read_input_tokens: 2,
    cache_creation_input_tokens: 3,
  },
});
function configured(
  type:
    | "claude-compatible"
    | "openai-compatible"
    | "gemini-compatible" = "claude-compatible",
) {
  return {
    ai: {
      activeProviderId: "native",
      providers: [
        {
          id: "native",
          type,
          baseUrl: `${baseURL}///`,
          apiKey: " test-key ",
          model: " claude-test ",
        },
      ],
    },
  };
}
function model() {
  return createClaudeLanguageModel({
    baseURL,
    apiKey: "test-key",
    modelId: "claude-test",
  });
}

beforeAll(async () => {
  server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    captured.push({
      path: request.url ?? "",
      headers: request.headers,
      body: JSON.parse(Buffer.concat(chunks).toString()),
    });
    response.writeHead(status, {
      "Content-Type": "application/json",
      "x-request-id": "req-native",
    });
    response.end(rawPayload ?? JSON.stringify(payload));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test transport address");
  baseURL = `http://127.0.0.1:${address.port}/v1`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});
beforeEach(() => {
  captured = [];
  status = 200;
  payload = nativeResponse("成功");
  rawPayload = undefined;
  vi.clearAllMocks();
  mocks.config.mockResolvedValue(configured());
});

describe("native Claude through the real AI SDK and HTTP transport", () => {
  it("maps system/messages/auth/settings and normalizes SDK text, stop and cached usage", async () => {
    const result = await generateText({
      model: model(),
      maxRetries: 0,
      maxOutputTokens: 25,
      temperature: 0,
      topP: 0.9,
      topK: 5,
      stopSequences: ["END"],
      messages: [
        { role: "system", content: "Keep the source language." },
        { role: "user", content: "First" },
        { role: "assistant", content: "Answer" },
        { role: "user", content: "Next" },
      ],
    });
    expect(captured).toHaveLength(1);
    expect(captured[0].path).toBe("/v1/messages");
    expect(captured[0].headers["x-api-key"]).toBe("test-key");
    expect(captured[0].headers["anthropic-version"]).toBe("2023-06-01");
    expect(captured[0].headers.authorization).toBeUndefined();
    expect(captured[0].body).toMatchObject({
      model: "claude-test",
      max_tokens: 25,
      stream: false,
      system: "Keep the source language.",
      temperature: 0,
      top_p: 0.9,
      top_k: 5,
      stop_sequences: ["END"],
      messages: [
        { role: "user", content: [{ type: "text", text: "First" }] },
        { role: "assistant", content: [{ type: "text", text: "Answer" }] },
        { role: "user", content: [{ type: "text", text: "Next" }] },
      ],
    });
    expect(captured[0].body).not.toHaveProperty("response_format");
    expect(result.text).toBe("成功");
    expect(result.finishReason).toBe("stop");
    expect(result.usage.inputTokens).toBe(15);
    expect(result.usage.outputTokens).toBe(3);
    expect(result.response.id).toBe("msg_native");
  });
  it("uses output_config.format JSON Schema and lets the SDK validate structured output", async () => {
    payload = nativeResponse('{"tags":["test"]}');
    const result = await generateText({
      model: model(),
      maxRetries: 0,
      prompt: "Tags",
      output: Output.object({
        schema: z.object({ tags: z.array(z.string()) }),
      }),
    });
    expect(result.output).toEqual({ tags: ["test"] });
    expect(captured[0].body).toMatchObject({
      output_config: {
        format: {
          type: "json_schema",
          schema: {
            type: "object",
            properties: { tags: { type: "array", items: { type: "string" } } },
            required: ["tags"],
            additionalProperties: false,
          },
        },
      },
    });
    expect(captured[0].body).not.toHaveProperty("response_format");
    expect(captured[0].body).not.toHaveProperty("tools");
    payload = nativeResponse('{"tags":[123]}');
    await expect(
      (async () => {
        const invalid = await generateText({
          model: model(),
          maxRetries: 0,
          prompt: "Tags",
          output: Output.object({
            schema: z.object({ tags: z.array(z.string()) }),
          }),
        });
        return invalid.output;
      })(),
    ).rejects.toThrow();
  });
  it.each([
    "invalid-json",
    "invalid-envelope",
    "missing-text",
  ])("rejects malformed native responses: %s", async (kind) => {
    if (kind === "invalid-json") rawPayload = "not-json";
    if (kind === "invalid-envelope")
      payload = { choices: [{ message: { content: "OpenAI response" } }] };
    if (kind === "missing-text")
      payload = { ...nativeResponse("ignored"), content: [{ type: "text" }] };
    await expect(
      generateText({ model: model(), maxRetries: 0, prompt: "Test" }),
    ).rejects.toBeInstanceOf(InvalidResponseDataError);
  });
  it("retains native HTTP status and body in SDK errors", async () => {
    status = 400;
    payload = {
      type: "error",
      error: { type: "invalid_request_error", message: "Unsupported model" },
    };
    await expect(
      generateText({ model: model(), maxRetries: 0, prompt: "Test" }),
    ).rejects.toMatchObject({
      name: "AI_APICallError",
      statusCode: 400,
      responseBody: JSON.stringify(payload),
    } satisfies Partial<APICallError>);
  });
});

describe("AI service protocol selection", () => {
  it("tests native Claude connections with the configured model and key", async () => {
    const result = await testAiConnection(context, {
      category: "third-party",
      compatType: "claude-compatible",
      baseUrl: ` ${baseURL}/// `,
      apiKey: " test-key ",
      model: " claude-test ",
    });
    expect(result).toEqual({
      data: { success: true, echo: "成功" },
      error: null,
    });
    expect(captured[0].path).toBe("/v1/messages");
    expect(captured[0].body.max_tokens).toBe(16);
    expect(captured[0].headers["x-api-key"]).toBe("test-key");
    expect(mocks.workersAI).not.toHaveBeenCalled();
  });
  it("uses native system and structured output for configured summary and moderation calls", async () => {
    payload = nativeResponse("Summary");
    expect(await summarizeText(context, "Source text")).toEqual({
      summary: "Summary",
    });
    expect(captured[0].body.system).toContain("内容摘要生成助手");
    payload = nativeResponse('{"verdict":"approve","reason":"On topic"}');
    expect(
      await moderateComment(context, {
        comment: "Thank you",
        post: { title: "Post" },
      }),
    ).toEqual({ verdict: "approve", reason: "On topic" });
    expect(captured[1].body).toHaveProperty(
      "output_config.format.type",
      "json_schema",
    );
    expect(captured.map((request) => request.path)).toEqual([
      "/v1/messages",
      "/v1/messages",
    ]);
  });
  it("reports native provider errors without switching to another transport", async () => {
    status = 400;
    payload = { error: { message: "Bad model" } };
    const result = await testAiConnection(context, {
      category: "third-party",
      compatType: "claude-compatible",
      baseUrl: baseURL,
      apiKey: "test-key",
      model: "claude-test",
    });
    expect(result.error).toMatchObject({ reason: "AI_CONNECTION_FAILED" });
    expect(captured).toHaveLength(1);
    expect(mocks.workersAI).not.toHaveBeenCalled();
  });
  it.each([
    "openai-compatible",
    "gemini-compatible",
  ] as const)("keeps %s on its configured OpenAI-compatible transport", async (compatType) => {
    payload = {
      id: "chat-test",
      model: "compatible-test",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "成功" },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
    };
    const result = await testAiConnection(context, {
      category: "third-party",
      compatType,
      baseUrl: baseURL,
      apiKey: "compatible-key",
      model: "compatible-test",
    });
    expect(result.error).toBeNull();
    expect(captured[0].path).toBe("/v1/chat/completions");
    expect(captured[0].headers.authorization).toBe("Bearer compatible-key");
    expect(captured[0].headers["x-api-key"]).toBeUndefined();
  });
});
