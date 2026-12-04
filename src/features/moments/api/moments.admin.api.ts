import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminMiddleware } from "@/lib/middlewares";
import {
  CreateMomentInputSchema,
  DeleteMomentInputSchema,
  UpdateMomentInputSchema,
} from "../moments.schema";
import * as MomentService from "../moments.service";

export const getMomentForEditFn = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .inputValidator(z.object({ id: z.number().int().positive() }))
  .handler(
    async ({ data, context }) =>
      await MomentService.getMomentForEdit(context, data),
  );

export const createMomentFn = createServerFn({
  method: "POST",
})
  .middleware([adminMiddleware])
  .inputValidator(CreateMomentInputSchema)
  .handler(
    async ({ data, context }) =>
      await MomentService.createMoment(context, data),
  );

export const updateMomentFn = createServerFn({
  method: "POST",
})
  .middleware([adminMiddleware])
  .inputValidator(UpdateMomentInputSchema)
  .handler(
    async ({ data, context }) =>
      await MomentService.updateMoment(context, data),
  );

export const deleteMomentFn = createServerFn({
  method: "POST",
})
  .middleware([adminMiddleware])
  .inputValidator(DeleteMomentInputSchema)
  .handler(
    async ({ data, context }) =>
      await MomentService.deleteMoment(context, data),
  );
