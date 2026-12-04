import { createServerFn } from "@tanstack/react-start";
import { TestAiConnectionInputSchema } from "@/features/ai/ai.schema";
import * as AiService from "@/features/ai/ai.service";
import { resolveSettingsTestConfig } from "@/features/config/api/settings-test-config";
import { aiConnectionDraft } from "@/features/config/config-test-input";
import { superAdminMiddleware } from "@/lib/middlewares";

export const testAiConnectionFn = createServerFn({
  method: "POST",
})
  .middleware([superAdminMiddleware])
  .inputValidator(TestAiConnectionInputSchema)
  .handler(async ({ data, context }) => {
    const resolved = await resolveSettingsTestConfig(
      context,
      "ai",
      aiConnectionDraft(data),
      data.expectedRevision,
      data.secrets,
    );
    return AiService.testAiConnection(context, {
      ...data,
      apiKey: resolved.ai?.providers?.[0]?.apiKey,
    });
  });
