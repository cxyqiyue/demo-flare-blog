import type { TestAiConnectionInput } from "@/features/ai/ai.schema";
import type { TestImageHostingConnectionInput } from "@/features/image-hosting/image-hosting.schema";
import type { SystemConfig } from "./config.schema";

export function aiConnectionDraft(data: TestAiConnectionInput): SystemConfig {
  return {
    ai: {
      providers:
        data.category === "third-party"
          ? [
              {
                id: data.providerId ?? "new-test-provider",
                name: "Connection test",
                type: data.compatType ?? "openai-compatible",
                baseUrl: data.baseUrl,
                apiKey: data.apiKey,
                model: data.model,
              },
            ]
          : [],
    },
  };
}
export function imageHostingConnectionDraft(
  data: TestImageHostingConnectionInput,
): SystemConfig {
  return {
    imageHosting:
      data.category === "api-key"
        ? {
            apiProviders: [
              {
                id: data.providerId ?? "new-test-provider",
                name: "Connection test",
                type: data.apiKeyProviderType ?? "imgbb",
                apiEndpoint: data.apiEndpoint,
                apiKey: data.apiKey,
              },
            ],
          }
        : { [data.category]: data[data.category] },
  };
}
export function imageHostingConnectionValues(
  data: TestImageHostingConnectionInput,
  config: SystemConfig,
): TestImageHostingConnectionInput {
  if (data.category === "api-key")
    return { ...data, apiKey: config.imageHosting?.apiProviders?.[0]?.apiKey };
  return { ...data, [data.category]: config.imageHosting?.[data.category] };
}
