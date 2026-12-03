import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  post: null as null | {
    id: number;
    authorId: string | null;
    visibility: "public" | "private" | "password";
    passwordHash: string | null;
  },
  recipient: null as null | {
    id: string;
    email: string;
    role: string | null;
  },
}));

vi.mock("@/features/posts/data/posts.data", () => ({
  findPostGateById: vi.fn(async (_db: DB, id: number) =>
    state.post?.id === id ? state.post : null,
  ),
}));
vi.mock("@/features/users/data/users.data", () => ({
  getUserById: vi.fn(async (_db: DB, id: string) =>
    state.recipient?.id === id ? state.recipient : null,
  ),
}));

import * as PostRepo from "@/features/posts/data/posts.data";
import * as UserRepo from "@/features/users/data/users.data";
import {
  canDeliverPublicReplyNotification,
  canDeliverReplyNotification,
} from "./reply-notification-access";

const context = {
  db: {} as DB,
  env: {
    ADMIN_EMAIL: "super@example.com",
    BETTER_AUTH_SECRET: "test-secret",
    BETTER_AUTH_URL: "https://blog.example.com",
    DOMAIN: "blog.example.com",
    GITHUB_CLIENT_ID: "client",
    GITHUB_CLIENT_SECRET: "secret",
  } as Env,
};
const postAccess = {
  kind: "post",
  postId: 7,
  recipientUserId: "user-1",
} as const;
const nonPostAccess = { kind: "non_post" } as const;

function createPostGate(
  overrides: Partial<NonNullable<typeof state.post>> = {},
): NonNullable<typeof state.post> {
  return {
    id: 7,
    authorId: "owner",
    visibility: "private",
    passwordHash: null,
    ...overrides,
  };
}

function createRecipient(
  overrides: Partial<NonNullable<typeof state.recipient>> = {},
): NonNullable<typeof state.recipient> {
  return {
    id: "user-1",
    email: "reader@example.com",
    role: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.post = createPostGate();
  state.recipient = createRecipient();
});

describe("reply notification access", () => {
  it("rejects legacy replies without access context before any lookup", async () => {
    expect(
      await canDeliverReplyNotification(
        context,
        undefined,
        "reader@example.com",
      ),
    ).toBe(false);
    expect(await canDeliverPublicReplyNotification(context, undefined)).toBe(
      false,
    );
    expect(PostRepo.findPostGateById).not.toHaveBeenCalled();
    expect(UserRepo.getUserById).not.toHaveBeenCalled();
  });

  it("queries the current gate and queued recipient identity using their IDs", async () => {
    const access = {
      kind: "post",
      postId: 19,
      recipientUserId: "current-author",
    } as const;
    state.post = createPostGate({ id: 19, authorId: "current-author" });
    state.recipient = createRecipient({ id: "current-author" });

    expect(
      await canDeliverReplyNotification(context, access, "reader@example.com"),
    ).toBe(true);
    expect(PostRepo.findPostGateById).toHaveBeenCalledExactlyOnceWith(
      context.db,
      19,
    );
    expect(UserRepo.getUserById).toHaveBeenCalledExactlyOnceWith(
      context.db,
      "current-author",
    );
  });

  it("fails closed when the published gate is absent", async () => {
    state.post = null; // deleted, draft, or unpublished posts are absent from this query
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "reader@example.com",
      ),
    ).toBe(false);
    expect(await canDeliverPublicReplyNotification(context, postAccess)).toBe(
      false,
    );
  });

  it("fails closed when the current recipient account is absent", async () => {
    state.post = createPostGate({ visibility: "public" });
    state.recipient = null;
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "reader@example.com",
      ),
    ).toBe(false);
  });

  it("fails closed when the current account has no email", async () => {
    state.post = createPostGate({ visibility: "public" });
    state.recipient = createRecipient({ email: "" });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "reader@example.com",
      ),
    ).toBe(false);
  });

  it("does not substitute a different post for the queued post ID", async () => {
    state.post = createPostGate({ id: 8, visibility: "public" });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "reader@example.com",
      ),
    ).toBe(false);
    expect(await canDeliverPublicReplyNotification(context, postAccess)).toBe(
      false,
    );
  });

  it("does not substitute another account that shares the queued address", async () => {
    state.post = createPostGate({ visibility: "public" });
    state.recipient = createRecipient({ id: "different-user" });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "reader@example.com",
      ),
    ).toBe(false);
    expect(UserRepo.getUserById).toHaveBeenCalledExactlyOnceWith(
      context.db,
      postAccess.recipientUserId,
    );
  });

  it("allows a public post for the current matching recipient", async () => {
    state.post = createPostGate({ visibility: "public" });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "reader@example.com",
      ),
    ).toBe(true);
  });

  it("normalizes the current account and queued recipient email for comparison", async () => {
    state.post = createPostGate({ visibility: "public" });
    state.recipient = createRecipient({ email: " READER@EXAMPLE.COM " });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        " reader@example.com ",
      ),
    ).toBe(true);
  });

  it.each([
    { visibility: "private", role: null },
    { visibility: "password", role: null },
    { visibility: "private", role: "admin" },
    { visibility: "password", role: "admin" },
  ] as const)("denies a recipient with role $role access to a $visibility post without an unlock grant", async ({
    visibility,
    role,
  }) => {
    state.post = createPostGate({ visibility, passwordHash: "hash" });
    state.recipient = createRecipient({ role });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "reader@example.com",
      ),
    ).toBe(false);
  });

  it.each([
    "private",
    "password",
  ] as const)("allows the current author to receive a %s post reply", async (visibility) => {
    state.post = createPostGate({
      authorId: postAccess.recipientUserId,
      visibility,
      passwordHash: "hash",
    });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "reader@example.com",
      ),
    ).toBe(true);
  });

  it.each([
    "private",
    "password",
  ] as const)("allows the email-derived superadmin to receive a %s post reply", async (visibility) => {
    state.post = createPostGate({ visibility, passwordHash: "hash" });
    state.recipient = createRecipient({
      email: " SUPER@example.com ",
      role: "user",
    });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "super@example.com",
      ),
    ).toBe(true);
  });

  it.each([
    "private",
    "password",
  ] as const)("rechecks the gate when a queued public post becomes %s", async (visibility) => {
    state.post = createPostGate({ visibility: "public" });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "reader@example.com",
      ),
    ).toBe(true);

    state.post = createPostGate({ visibility, passwordHash: "new-hash" });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "reader@example.com",
      ),
    ).toBe(false);
    expect(PostRepo.findPostGateById).toHaveBeenCalledTimes(2);
    expect(UserRepo.getUserById).toHaveBeenCalledTimes(2);
  });

  it("rejects a queued address after the current account changes email", async () => {
    state.post = createPostGate({ visibility: "public" });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "reader@example.com",
      ),
    ).toBe(true);

    state.recipient = createRecipient({ email: "new-address@example.com" });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "reader@example.com",
      ),
    ).toBe(false);
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "new-address@example.com",
      ),
    ).toBe(true);
    expect(UserRepo.getUserById).toHaveBeenCalledTimes(3);
  });

  it.each([
    "private",
    "password",
  ] as const)("revokes queued author access when the %s post changes owner", async (visibility) => {
    state.post = createPostGate({
      authorId: postAccess.recipientUserId,
      visibility,
      passwordHash: "hash",
    });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "reader@example.com",
      ),
    ).toBe(true);

    state.post = createPostGate({ visibility, passwordHash: "hash" });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "reader@example.com",
      ),
    ).toBe(false);
  });

  it("revokes queued superadmin access when the configured administrator changes", async () => {
    state.recipient = createRecipient({
      email: "super@example.com",
      role: "admin",
    });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "super@example.com",
      ),
    ).toBe(true);

    const currentContext = {
      ...context,
      env: { ...context.env, ADMIN_EMAIL: "new-super@example.com" },
    };
    expect(
      await canDeliverReplyNotification(
        currentContext,
        postAccess,
        "super@example.com",
      ),
    ).toBe(false);
  });

  it("rechecks the current email-derived privilege after an account email change", async () => {
    state.recipient = createRecipient({
      email: "super@example.com",
      role: "admin",
    });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "super@example.com",
      ),
    ).toBe(true);

    state.recipient = createRecipient({
      email: "former-super@example.com",
      role: "admin",
    });
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "super@example.com",
      ),
    ).toBe(false);
    expect(
      await canDeliverReplyNotification(
        context,
        postAccess,
        "former-super@example.com",
      ),
    ).toBe(false);
  });

  it("keeps explicit non-post replies on their existing path without post or account queries", async () => {
    state.post = null;
    state.recipient = null;
    expect(
      await canDeliverReplyNotification(
        context,
        nonPostAccess,
        "reader@example.com",
      ),
    ).toBe(true);
    expect(
      await canDeliverPublicReplyNotification(context, nonPostAccess),
    ).toBe(true);
    expect(PostRepo.findPostGateById).not.toHaveBeenCalled();
    expect(UserRepo.getUserById).not.toHaveBeenCalled();
  });
});

describe("generic webhook reply notification access", () => {
  it.each([
    { visibility: "public", allowed: true },
    { visibility: "private", allowed: false },
    { visibility: "password", allowed: false },
  ] as const)("allows=$allowed for a current $visibility post without recipient privileges", async ({
    visibility,
    allowed,
  }) => {
    state.post = createPostGate({
      authorId: postAccess.recipientUserId,
      visibility,
      passwordHash: "hash",
    });
    state.recipient = createRecipient({
      email: "super@example.com",
      role: "admin",
    });
    expect(await canDeliverPublicReplyNotification(context, postAccess)).toBe(
      allowed,
    );
    expect(PostRepo.findPostGateById).toHaveBeenCalledExactlyOnceWith(
      context.db,
      postAccess.postId,
    );
    expect(UserRepo.getUserById).not.toHaveBeenCalled();
  });

  it("rechecks a queued public post after its visibility changes to private", async () => {
    state.post = createPostGate({ visibility: "public" });
    expect(await canDeliverPublicReplyNotification(context, postAccess)).toBe(
      true,
    );

    state.post = createPostGate({ visibility: "private" });
    expect(await canDeliverPublicReplyNotification(context, postAccess)).toBe(
      false,
    );
    expect(PostRepo.findPostGateById).toHaveBeenCalledTimes(2);
    expect(UserRepo.getUserById).not.toHaveBeenCalled();
  });
});
