import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Session = { user: { role?: string | null; isSuperAdmin?: boolean } };
const state = vi.hoisted(() => ({
  session: { user: { role: "admin", isSuperAdmin: false } } as Session,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useRouteContext: () => ({ session: state.session }),
  }),
  redirect: (options: { to: string }) => ({ redirect: options.to }),
}));
vi.mock("@/features/auth/queries", () => ({
  sessionQuery: { queryKey: ["session"] },
}));
vi.mock("@/features/categories/queries", () => ({
  categoriesManageQueryOptions: { queryKey: ["categories", "manage"] },
}));
vi.mock("@/features/categories/components/category-manager", () => ({
  CategoryManager: ({ canManage }: { canManage: boolean }) =>
    createElement("div", { "data-can-manage": String(canManage) }),
}));

import { categoriesManageQueryOptions } from "./queries";
import { Route } from "../../routes/admin/categories/index";

type Context = {
  queryClient: {
    ensureQueryData: ReturnType<typeof vi.fn>;
    prefetchQuery: ReturnType<typeof vi.fn>;
  };
};
const options = Route.options as unknown as {
  beforeLoad: (args: { context: Context }) => Promise<{ session: Session }>;
  loader: (args: { context: Context }) => Promise<unknown>;
  component: () => ReturnType<typeof createElement>;
};

beforeEach(() => {
  state.session = { user: { role: "admin", isSuperAdmin: false } };
});

describe("categories management route roles", () => {
  it.each([
    { role: "admin", isSuperAdmin: false },
    { role: null, isSuperAdmin: true },
  ])("allows live administrator reads for %j and prefetches the complete manager query", async (user) => {
    const session = { user };
    const context: Context = {
      queryClient: {
        ensureQueryData: vi.fn().mockResolvedValue(session),
        prefetchQuery: vi.fn(),
      },
    };
    await expect(options.beforeLoad({ context })).resolves.toEqual({ session });
    await options.loader({ context });
    expect(context.queryClient.prefetchQuery).toHaveBeenCalledWith(
      categoriesManageQueryOptions,
    );
  });

  it.each([
    [null, "/login"],
    [{ user: { role: null, isSuperAdmin: false } }, "/"],
    [{ user: { role: "reader", isSuperAdmin: false } }, "/"],
  ])("rejects anonymous, reader and former-owner sessions (%j)", async (session, to) => {
    const context: Context = {
      queryClient: {
        ensureQueryData: vi.fn().mockResolvedValue(session),
        prefetchQuery: vi.fn(),
      },
    };
    await expect(options.beforeLoad({ context })).rejects.toEqual({
      redirect: to,
    });
    expect(context.queryClient.prefetchQuery).not.toHaveBeenCalled();
  });

  it.each([
    false,
    true,
  ])("passes write authority only from the super administrator flag (%s)", (isSuperAdmin) => {
    state.session = { user: { role: "admin", isSuperAdmin } };
    expect(renderToStaticMarkup(createElement(options.component))).toContain(
      `data-can-manage="${isSuperAdmin}"`,
    );
  });
});
