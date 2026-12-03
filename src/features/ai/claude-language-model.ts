import {
  APICallError,
  InvalidResponseDataError,
  type LanguageModel,
  UnsupportedFunctionalityError,
} from "ai";
import { z } from "zod";

type ClaudeModel = Extract<LanguageModel, { specificationVersion: "v3" }>;
type GenerateOptions = Parameters<ClaudeModel["doGenerate"]>[0];
type GenerateResult = Awaited<ReturnType<ClaudeModel["doGenerate"]>>;

const MessageResponseSchema = z.object({
  id: z.string().optional(),
  model: z.string().optional(),
  content: z.array(
    z.object({ type: z.string(), text: z.string().optional() }).passthrough(),
  ),
  stop_reason: z.string().nullable(),
  usage: z.object({
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
    cache_read_input_tokens: z.number().int().nonnegative().optional(),
    cache_creation_input_tokens: z.number().int().nonnegative().optional(),
  }),
});

function unsupported(functionality: string): never {
  throw new UnsupportedFunctionalityError({ functionality });
}

function finishReason(raw: string | null): GenerateResult["finishReason"] {
  const unified =
    raw === "end_turn" || raw === "stop_sequence"
      ? "stop"
      : raw === "max_tokens" || raw === "model_context_window_exceeded"
        ? "length"
        : raw === "tool_use"
          ? "tool-calls"
          : raw === "refusal"
            ? "content-filter"
            : "other";
  return { unified, raw: raw ?? undefined };
}

/** Native Messages adapter for the application's non-streaming text/JSON calls. */
export function createClaudeLanguageModel(config: {
  baseURL: string;
  apiKey?: string;
  modelId: string;
}): ClaudeModel {
  const url = `${config.baseURL.replace(/\/+$/, "")}/messages`;
  return {
    specificationVersion: "v3",
    provider: "claude-compatible.messages",
    modelId: config.modelId,
    supportedUrls: {},
    async doGenerate(options: GenerateOptions): Promise<GenerateResult> {
      if (options.tools?.length || options.toolChoice) {
        unsupported("Claude tool calls");
      }
      if (
        options.responseFormat?.type === "json" &&
        !options.responseFormat.schema
      ) {
        unsupported("Claude JSON output without a JSON Schema");
      }
      const system: string[] = [];
      const messages: Array<{
        role: "user" | "assistant";
        content: Array<{ type: "text"; text: string }>;
      }> = [];
      for (const message of options.prompt) {
        if (message.role === "system") {
          system.push(message.content);
          continue;
        }
        if (message.role !== "user" && message.role !== "assistant") {
          unsupported("Claude tool messages");
        }
        const content = message.content.map((part) => {
          if (part.type !== "text") unsupported(`Claude ${part.type} content`);
          return { type: "text" as const, text: part.text };
        });
        messages.push({ role: message.role, content });
      }
      const body = {
        model: config.modelId,
        max_tokens: options.maxOutputTokens ?? 4096,
        stream: false,
        ...(system.length ? { system: system.join("\n\n") } : {}),
        messages,
        ...(options.temperature !== undefined
          ? { temperature: options.temperature }
          : {}),
        ...(options.topP !== undefined ? { top_p: options.topP } : {}),
        ...(options.topK !== undefined ? { top_k: options.topK } : {}),
        ...(options.stopSequences?.length
          ? { stop_sequences: options.stopSequences }
          : {}),
        ...(options.responseFormat?.type === "json"
          ? {
              output_config: {
                format: {
                  type: "json_schema",
                  schema: options.responseFormat.schema,
                },
              },
            }
          : {}),
      };
      const headers = new Headers();
      for (const [name, value] of Object.entries(options.headers ?? {})) {
        if (value !== undefined) headers.set(name, value);
      }
      headers.set("Content-Type", "application/json");
      if (config.apiKey) headers.set("x-api-key", config.apiKey);
      headers.set("anthropic-version", "2023-06-01");
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: options.abortSignal,
      });
      const responseBody = await response.text();
      const responseHeaders = Object.fromEntries(response.headers);
      if (!response.ok) {
        throw new APICallError({
          message: `Claude Messages request failed (${response.status})`,
          url,
          requestBodyValues: body,
          statusCode: response.status,
          responseHeaders,
          responseBody,
        });
      }
      let raw: unknown;
      try {
        raw = JSON.parse(responseBody);
      } catch {
        throw new InvalidResponseDataError({
          data: responseBody,
          message: "Claude returned invalid JSON",
        });
      }
      const parsed = MessageResponseSchema.safeParse(raw);
      if (!parsed.success) {
        throw new InvalidResponseDataError({
          data: raw,
          message: "Invalid Claude Messages response",
        });
      }
      const data = parsed.data;
      const content: Array<{ type: "text"; text: string }> = [];
      for (const block of data.content) {
        if (block.type === "text") {
          if (block.text === undefined) {
            throw new InvalidResponseDataError({
              data: raw,
              message: "Claude text block has no text",
            });
          }
          content.push({ type: "text", text: block.text });
        }
      }
      if (!content.length) {
        throw new InvalidResponseDataError({
          data: raw,
          message: "Claude response contains no text",
        });
      }
      const cacheRead = data.usage.cache_read_input_tokens ?? 0;
      const cacheWrite = data.usage.cache_creation_input_tokens ?? 0;
      return {
        content,
        finishReason: finishReason(data.stop_reason),
        usage: {
          inputTokens: {
            total: data.usage.input_tokens + cacheRead + cacheWrite,
            noCache: data.usage.input_tokens,
            cacheRead,
            cacheWrite,
          },
          outputTokens: {
            total: data.usage.output_tokens,
            text: data.usage.output_tokens,
            reasoning: undefined,
          },
        },
        warnings: [],
        request: { body: JSON.stringify(body) },
        response: {
          id: data.id,
          modelId: data.model,
          headers: responseHeaders,
          body: raw,
        },
      };
    },
    async doStream() {
      return unsupported("Claude streaming");
    },
  };
}
