import { Hono } from "hono";
import * as TagService from "@/features/tags/tags.service";
import { getServiceContext } from "@/lib/hono/helper";
import {
  baseMiddleware,
  privateNoStoreMiddleware,
} from "@/lib/hono/middlewares";

const app = new Hono<{ Bindings: Env }>();

app.use("*", baseMiddleware, privateNoStoreMiddleware);

const route = app.get("/", async (c) => {
  const result = await TagService.getPublicTags(getServiceContext(c));
  return c.json(result);
});

export default route;
