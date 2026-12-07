import { beforeEach, describe, expect, it, vi } from "vitest";

type MiddlewareContext = Record<string, unknown>;
type MiddlewareResult = { context?: MiddlewareContext } | undefined;
type MiddlewareCallback = (args: {
  context: MiddlewareContext;
  next: (value?: MiddlewareResult) => Promise<unknown>;
}) => Promise<unknown>;
type Middleware = { dependencies: Middleware[]; callback: MiddlewareCallback };
type ServerHandler = (args: {
  context: MiddlewareContext;
  data: unknown;
}) => Promise<unknown>;

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  list: vi.fn(),
  count: vi.fn(),
  authors: vi.fn(),
  db: {},
}));
vi.mock("@tanstack/react-start", () => {
  function flatten(items: Middleware[]): MiddlewareCallback[] {
    return items.flatMap((item) => [
      ...flatten(item.dependencies),
      item.callback,
    ]);
  }
  return {
    createMiddleware: () => {
      let dependencies: Middleware[] = [];
      const builder = {
        middleware: (items: Middleware[]) => {
          dependencies = items;
          return builder;
        },
        server: (callback: MiddlewareCallback) => ({ dependencies, callback }),
      };
      return builder;
    },
    createServerFn: () => {
      let middlewares: Middleware[] = [];
      let schema: { parse: (input: unknown) => unknown } | undefined;
      const builder = {
        middleware: (items: Middleware[]) => {
          middlewares = items;
          return builder;
        },
        inputValidator: (value: typeof schema) => {
          schema = value;
          return builder;
        },
        handler:
          (handler: ServerHandler) =>
          async ({
            data,
            context,
          }: {
            data?: unknown;
            context: MiddlewareContext;
          }) => {
            const callbacks = flatten(middlewares);
            async function run(
              index: number,
              current: MiddlewareContext,
            ): Promise<unknown> {
              if (index === callbacks.length)
                return handler({
                  context: current,
                  data: schema ? schema.parse(data) : data,
                });
              return callbacks[index]({
                context: current,
                next: async (value) =>
                  run(index + 1, { ...current, ...value?.context }),
              });
            }
            return run(0, context);
          },
      };
      return builder;
    },
  };
});
vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeaders: () => new Headers(),
  getRequestHeader: () => undefined,
}));
vi.mock("@/lib/db", () => ({ getDb: () => mocks.db }));
vi.mock("@/lib/auth/auth.server", () => ({ getAuth: () => ({}) }));
vi.mock("@/lib/auth/session", () => ({ getActiveSession: mocks.session }));
vi.mock("../data/users.data", () => ({
  getAllUsers: mocks.list,
  getUsersCount: mocks.count,
  getAuthorAccountOptions: mocks.authors,
}));

import { getPostAuthorManagerFn, listUsersFn } from "./users.admin.api";

const env = {
  ADMIN_EMAIL: "root@example.com",
  DOMAIN: "example.com",
  LOCALE: "en",
  BETTER_AUTH_SECRET: "synthetic-secret",
  BETTER_AUTH_URL: "https://example.com",
  GITHUB_CLIENT_ID: "synthetic-client",
  GITHUB_CLIENT_SECRET: "synthetic-secret",
};
function invoke(fn: unknown, data?: unknown) {
  return (
    fn as (input: {
      context: { env: typeof env };
      data?: unknown;
    }) => Promise<unknown>
  )({ context: { env }, data });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue(null);
  mocks.list.mockResolvedValue([]);
  mocks.count.mockResolvedValue(0);
  mocks.authors.mockResolvedValue([]);
});

describe("user management ServerFn authorization through actual middleware callbacks", () => {
  it.each([
    ["anonymous", null],
    [
      "reader",
      { user: { id: "reader", email: "reader@example.com", role: null } },
    ],
    [
      "ordinary admin",
      { user: { id: "manager", email: "manager@example.com", role: "admin" } },
    ],
  ])("denies %s before any management repository read", async (_label, session) => {
    mocks.session.mockResolvedValue(session);
    await expect(
      invoke(listUsersFn, { offset: 0, limit: 20, search: "private" }),
    ).rejects.toThrow();
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.count).not.toHaveBeenCalled();
  });

  it("preserves superadmin paging/search and management result mapping independently of role", async () => {
    mocks.session.mockResolvedValue({
      user: { id: "root", email: "root@example.com", role: null },
    });
    const page = [
      {
        id: "managed",
        name: "Managed",
        email: "managed@example.com",
        banned: 1,
        banReason: "Review",
        banExpires: null,
        role: null,
      },
    ];
    mocks.list.mockResolvedValue(page);
    mocks.count.mockResolvedValue(23);
    const input = { offset: 20, limit: 5, search: "managed" };
    expect(await invoke(listUsersFn, input)).toEqual({
      items: [{ ...page[0], banned: true, isSuperAdmin: false }],
      total: 23,
      currentUser: {
        id: "root",
        email: "root@example.com",
        role: null,
        isSuperAdmin: true,
      },
    });
    expect(mocks.list).toHaveBeenCalledExactlyOnceWith(mocks.db, input);
    expect(mocks.count).toHaveBeenCalledExactlyOnceWith(mocks.db, input.search);
  });

  it("retains the narrow ordinary-admin Post author-manager response", async () => {
    mocks.session.mockResolvedValue({
      user: { id: "manager", email: "manager@example.com", role: "admin" },
    });
    expect(await invoke(getPostAuthorManagerFn)).toEqual({
      canEdit: false,
      accounts: [],
    });
    expect(mocks.authors).not.toHaveBeenCalled();
    expect(mocks.list).not.toHaveBeenCalled();
  });
});
