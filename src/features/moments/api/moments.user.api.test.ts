import { describe, expect, it, vi } from "vitest";
import type { z } from "zod";

const mocks = vi.hoisted(() => ({
  auth: { name: "authenticated-current-user" },
  db: { name: "database" },
  read: vi.fn(async () => ({ likedIds: [1], likeCounts: { 1: 1 } })),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const definition = {
      middlewares: [] as unknown[],
      validator: undefined as unknown,
      handler: undefined as unknown,
    };
    const chain = {
      middleware: (middlewares: unknown[]) => {
        definition.middlewares = middlewares;
        return chain;
      },
      inputValidator: (validator: unknown) => {
        definition.validator = validator;
        return chain;
      },
      handler: (handler: unknown) => {
        definition.handler = handler;
        return definition;
      },
    };
    return chain;
  },
}));
vi.mock("@/lib/middlewares", () => ({
  authMiddleware: mocks.auth,
  dbMiddleware: mocks.db,
  createRateLimitMiddleware: () => ({ name: "rate-limit" }),
}));
vi.mock("../data/moments.data", () => ({ findMomentPage: vi.fn() }));
vi.mock("../moments.service", () => ({
  getMomentLikeState: mocks.read,
  getPublicMomentsPage: vi.fn(),
  toggleMomentLike: vi.fn(),
}));

import {
  getMomentLikeStateFn,
  getPublicMomentsPageFn,
} from "./moments.user.api";

describe("Moment like state ServerFn wiring", () => {
  it("requires auth independently from the shared public page and only accepts bounded IDs", async () => {
    type Definition = {
      middlewares: unknown[];
      validator: z.ZodType;
      handler: (input: { data: unknown; context: unknown }) => Promise<unknown>;
    };
    const endpoint = getMomentLikeStateFn as unknown as Definition;
    const publicEndpoint = getPublicMomentsPageFn as unknown as Definition;
    expect(endpoint.middlewares).toEqual([mocks.auth]);
    expect(publicEndpoint.middlewares).toEqual([mocks.db]);
    const context = { session: { user: { id: "actual-session-user" } } };
    const data = endpoint.validator.parse({
      momentIds: [1],
      userId: "spoofed",
    });
    expect(data).toEqual({ momentIds: [1] });
    await endpoint.handler({ data, context });
    expect(mocks.read).toHaveBeenCalledWith(context, { momentIds: [1] });
    expect(
      endpoint.validator.safeParse({ momentIds: Array(101).fill(1) }).success,
    ).toBe(false);
  });
});
