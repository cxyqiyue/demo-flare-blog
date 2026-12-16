import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { reconcileLegacyS3 } from "@/features/media/service/legacy-s3.service";
import { superAdminMiddleware } from "@/lib/middlewares";

export const reconcileLegacyS3Fn = createServerFn({ method: "POST" })
  .middleware([superAdminMiddleware])
  .inputValidator(
    z.strictObject({
      after: z.number().int().nonnegative(),
      confirm: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    }),
  )
  .handler(({ context, data }) => reconcileLegacyS3(context, data));
