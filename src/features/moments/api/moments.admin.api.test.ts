import { describe, expect, it, vi } from "vitest";
import type { z } from "zod";

const mocks = vi.hoisted(() => ({
  admin: { name: "admin" },
  read: vi.fn(async () => ({
    data: { id: 7, saveToken: "current-token" },
    error: null,
  })),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: (options: { method: string }) => {
    const definition = {
      method: options.method,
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
vi.mock("@/lib/middlewares", () => ({ adminMiddleware: mocks.admin }));
vi.mock("../moments.service", () => ({
  getMomentForEdit: mocks.read,
  createMoment: vi.fn(),
  updateMoment: vi.fn(),
  deleteMoment: vi.fn(),
}));

import { getMomentForEditFn } from "./moments.admin.api";

describe("Moment management baseline endpoint", () => {
  it("requires admin middleware and forwards only a positive integer ID to the owner-checked read", async () => {
    const endpoint = getMomentForEditFn as unknown as {
      method: string;
      middlewares: unknown[];
      validator: z.ZodType;
      handler: (args: { data: unknown; context: unknown }) => Promise<unknown>;
    };
    expect(endpoint.method).toBe("GET");
    expect(endpoint.middlewares).toEqual([mocks.admin]);
    for (const id of [0, -1, 1.5, "7"])
      expect(endpoint.validator.safeParse({ id }).success).toBe(false);
    const data = endpoint.validator.parse({
      id: 7,
      authorUserId: "spoofed",
      saveToken: "old",
    });
    expect(data).toEqual({ id: 7 });
    const context = { session: { user: { id: "current-admin" } } };
    await expect(endpoint.handler({ context, data })).resolves.toEqual({
      data: { id: 7, saveToken: "current-token" },
      error: null,
    });
    expect(mocks.read).toHaveBeenCalledExactlyOnceWith(context, { id: 7 });
  });
});
