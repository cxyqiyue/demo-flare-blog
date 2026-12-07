import { eq } from "drizzle-orm";
import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as CommentService from "./comments.service";
import * as CommentRepo from "./data/comments.data";
import * as NotificationPublisher from "@/features/notification/service/notification.publisher";
import * as WorkflowHelpers from "./workflows/helpers";
import {
  CommentsTable,
  type CommentStatus,
  MomentsTable,
  user,
} from "@/lib/db/schema";

const content = {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Comment" }] },
  ],
};
const target = { momentId: 1 };
let database: ReturnType<typeof createNodeD1>;
const workflow = { create: vi.fn().mockResolvedValue({ id: "moderation" }) };
const env = {
  ADMIN_EMAIL: "root@example.com",
  DOMAIN: "example.com",
  LOCALE: "en",
  BETTER_AUTH_SECRET: "synthetic-secret",
  BETTER_AUTH_URL: "https://example.com",
  GITHUB_CLIENT_ID: "synthetic-client",
  GITHUB_CLIENT_SECRET: "synthetic-client-secret",
  COMMENT_MODERATION_WORKFLOW: workflow,
} as unknown as Env;
function readContext(id?: string, role: string | null = null) {
  return {
    db: database.db,
    env,
    session: id
      ? { user: { id, name: id, email: `${id}@example.com`, role } }
      : null,
  } as DbContext & { session: AuthContext["session"] | null };
}
function writeContext(id = "reader", role: string | null = null) {
  return {
    ...readContext(id, role),
    executionCtx: { waitUntil: vi.fn() },
  } as unknown as AuthContext & { executionCtx: ExecutionContext };
}
async function root(status: CommentStatus = "published", userId = "author") {
  return CommentRepo.insertComment(database.db, {
    ...target,
    userId,
    status,
    content,
  });
}
async function reply(
  rootId: number,
  options: {
    status?: CommentStatus;
    userId?: string;
    replyToCommentId?: number;
    momentId?: number;
  } = {},
) {
  return CommentRepo.insertComment(database.db, {
    ...target,
    content,
    rootId,
    replyToCommentId: rootId,
    userId: "reader",
    status: "published",
    ...options,
  });
}
beforeEach(async () => {
  database = createNodeD1();
  await database.db.insert(user).values([
    { id: "author", name: "Hidden Author", email: "author@example.com" },
    { id: "reader", name: "Reader", email: "reader@example.com" },
    { id: "other", name: "Other", email: "other@example.com" },
  ]);
  await database.db.insert(MomentsTable).values([{ id: 1 }, { id: 2 }]);
  workflow.create.mockClear();
  vi.spyOn(
    NotificationPublisher,
    "publishNotificationEvent",
  ).mockResolvedValue();
  vi.spyOn(WorkflowHelpers, "sendReplyNotification").mockResolvedValue();
});
afterEach(() => {
  vi.restoreAllMocks();
  database.close();
});

const hiddenStatuses = ["pending", "verifying", "blocked"] as const;
describe("public Comment thread visibility over real SQL", () => {
  it.each(
    hiddenStatuses,
  )("closes direct replies and both counts when root becomes %s", async (status) => {
    const thread = await root();
    const child = await reply(thread.id);
    expect(
      (
        await CommentService.getRepliesByRootId(readContext(), {
          ...target,
          rootId: thread.id,
        })
      ).items[0].id,
    ).toBe(child.id);
    await CommentRepo.updateComment(database.db, thread.id, { status });
    for (const viewerId of [undefined, "reader", "other"]) {
      expect(
        await CommentService.getRepliesByRootId(
          readContext(viewerId, "admin"),
          { ...target, rootId: thread.id, viewerId },
        ),
      ).toEqual({ items: [], total: 0 });
      expect(
        await CommentRepo.getReplyCountByRootId(
          database.db,
          target,
          thread.id,
          { viewerId },
        ),
      ).toBe(0);
      expect(
        await CommentRepo.getRepliesByRootIdCount(
          database.db,
          target,
          thread.id,
          { viewerId },
        ),
      ).toBe(0);
    }
    const own = await CommentService.getRepliesByRootId(readContext("author"), {
      ...target,
      rootId: thread.id,
      viewerId: "author",
    });
    expect(own.total).toBe(status === "blocked" ? 0 : 1);
    expect(own.items.map((item) => item.id)).toEqual(
      status === "blocked" ? [] : [child.id],
    );
  });

  it.each(
    hiddenStatuses,
  )("hides the identity of an existing reply target after it becomes %s", async (status) => {
    const thread = await root();
    const parent = await reply(thread.id, { userId: "author" });
    const child = await reply(thread.id, { replyToCommentId: parent.id });
    const read = (viewerId?: string) =>
      CommentService.getRepliesByRootId(readContext(viewerId), {
        ...target,
        rootId: thread.id,
        viewerId,
      });
    expect(
      (await read()).items.find((item) => item.id === child.id)?.replyTo,
    ).toEqual({ id: "author", name: "Hidden Author" });
    await CommentRepo.updateComment(database.db, parent.id, { status });
    for (const viewerId of [undefined, "reader", "other"]) {
      const result = await read(viewerId);
      expect(
        result.items.find((item) => item.id === child.id)?.replyTo,
      ).toBeNull();
      expect(
        result.items.find((item) => item.id === parent.id),
      ).toBeUndefined();
      expect(result.total).toBe(1);
    }
    const own = await read("author");
    expect(own.items.find((item) => item.id === child.id)?.replyTo).toEqual(
      status === "blocked" ? null : { id: "author", name: "Hidden Author" },
    );
  });

  it("retains a reader's own verifying reply without revealing its hidden parent", async () => {
    const thread = await root();
    const parent = await reply(thread.id, {
      userId: "author",
      status: "pending",
    });
    const child = await reply(thread.id, {
      status: "verifying",
      replyToCommentId: parent.id,
    });
    const result = await CommentService.getRepliesByRootId(
      readContext("reader"),
      { ...target, rootId: thread.id, viewerId: "reader" },
    );
    expect(result.items).toEqual([
      expect.objectContaining({
        id: child.id,
        status: "verifying",
        replyTo: null,
      }),
    ]);
    expect(result.total).toBe(1);
  });

  it("rejects a non-root ID, a different target, and malformed cross-thread replyTo references", async () => {
    const first = await root();
    const second = await root();
    const child = await reply(first.id);
    await reply(child.id);
    expect(
      await CommentService.getRepliesByRootId(readContext(), {
        ...target,
        rootId: child.id,
      }),
    ).toEqual({ items: [], total: 0 });
    expect(
      await CommentService.getRepliesByRootId(readContext(), {
        momentId: 2,
        rootId: first.id,
      }),
    ).toEqual({ items: [], total: 0 });
    const differentTarget = await reply(first.id, {
      userId: "author",
      momentId: 2,
    });
    const wrongThread = await reply(first.id, { replyToCommentId: second.id });
    const wrongTarget = await reply(first.id, {
      replyToCommentId: differentTarget.id,
    });
    const result = await CommentService.getRepliesByRootId(readContext(), {
      ...target,
      rootId: first.id,
    });
    expect(
      result.items.find((item) => item.id === wrongThread.id)?.replyTo,
    ).toBeNull();
    expect(
      result.items.find((item) => item.id === wrongTarget.id)?.replyTo,
    ).toBeNull();
  });

  it("keeps deleted roots/replies as anonymous tombstones and visible siblings readable", async () => {
    const thread = await root("deleted");
    const parent = await reply(thread.id, {
      userId: "author",
      status: "deleted",
    });
    const child = await reply(thread.id, { replyToCommentId: parent.id });
    const result = await CommentService.getRepliesByRootId(readContext(), {
      ...target,
      rootId: thread.id,
    });
    expect(result.total).toBe(2);
    expect(result.items.find((item) => item.id === parent.id)).toMatchObject({
      user: null,
      userId: null,
      content: { type: "doc", content: [] },
      replyTo: null,
    });
    expect(
      result.items.find((item) => item.id === child.id)?.replyTo,
    ).toBeNull();
    const roots = await CommentService.getRootCommentsByTarget(
      readContext(),
      target,
    );
    expect(roots.items[0]).toMatchObject({
      id: thread.id,
      user: null,
      userId: null,
      replyCount: 2,
    });
  });

  it("keeps authorized management reads of hidden threads unchanged", async () => {
    const thread = await root("blocked");
    const child = await reply(thread.id, {
      status: "pending",
      userId: "author",
    });
    const management = await CommentService.getAllComments(
      { db: database.db, env },
      { momentId: 1 },
    );
    expect(management.total).toBe(2);
    expect(
      management.items.find((item) => item.id === child.id)?.replyToUser,
    ).toEqual({ id: "author", name: "Hidden Author" });
  });
});

describe("reply creation visibility admission", () => {
  it.each(
    hiddenStatuses,
  )("denies another user's %s root before persistence/moderation/notification", async (status) => {
    const thread = await root(status);
    const insert = vi.spyOn(CommentRepo, "insertComment");
    for (const role of [null, "admin"]) {
      const result = await CommentService.createComment(
        writeContext("reader", role),
        { ...target, rootId: thread.id, content },
      );
      expect(result.error?.reason).toBe("ROOT_COMMENT_NOT_FOUND");
    }
    expect(insert).not.toHaveBeenCalled();
    expect(workflow.create).not.toHaveBeenCalled();
    expect(
      NotificationPublisher.publishNotificationEvent,
    ).not.toHaveBeenCalled();
    expect(WorkflowHelpers.sendReplyNotification).not.toHaveBeenCalled();
  });

  it.each(
    hiddenStatuses,
  )("denies another user's %s reply target without creating an own verifying receipt", async (status) => {
    const thread = await root();
    const parent = await reply(thread.id, { status, userId: "author" });
    const insert = vi.spyOn(CommentRepo, "insertComment");
    const result = await CommentService.createComment(writeContext(), {
      ...target,
      rootId: thread.id,
      replyToCommentId: parent.id,
      content,
    });
    expect(result.error?.reason).toBe("REPLY_TO_COMMENT_NOT_FOUND");
    expect(insert).not.toHaveBeenCalled();
    expect(workflow.create).not.toHaveBeenCalled();
    expect(
      NotificationPublisher.publishNotificationEvent,
    ).not.toHaveBeenCalled();
  });

  it.each([
    "pending",
    "verifying",
    "published",
    "deleted",
  ] as const)("allows own %s root and parent while preserving thread structure", async (status) => {
    const thread = await root(status, "reader");
    const parent = await reply(thread.id, { status });
    const result = await CommentService.createComment(writeContext(), {
      ...target,
      rootId: thread.id,
      replyToCommentId: parent.id,
      content,
    });
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({
      userId: "reader",
      status: "verifying",
      rootId: thread.id,
      replyToCommentId: parent.id,
    });
    expect(workflow.create).toHaveBeenCalledOnce();
  });

  it("denies a blocked own root and retains cross-root/target validation", async () => {
    const blocked = await root("blocked", "reader");
    expect(
      (
        await CommentService.createComment(writeContext(), {
          ...target,
          rootId: blocked.id,
          content,
        })
      ).error?.reason,
    ).toBe("ROOT_COMMENT_NOT_FOUND");
    const first = await root();
    const second = await root();
    const parent = await reply(second.id);
    expect(
      (
        await CommentService.createComment(writeContext(), {
          ...target,
          rootId: first.id,
          replyToCommentId: parent.id,
          content,
        })
      ).error?.reason,
    ).toBe("REPLY_TO_COMMENT_ROOT_MISMATCH");
    expect(
      (
        await CommentService.createComment(writeContext(), {
          momentId: 2,
          rootId: first.id,
          content,
        })
      ).error?.reason,
    ).toBe("ROOT_COMMENT_POST_MISMATCH");
    expect(
      (
        await CommentService.createComment(writeContext(), {
          ...target,
          rootId: parent.id,
          content,
        })
      ).error?.reason,
    ).toBe("INVALID_ROOT_ID");
    expect(workflow.create).not.toHaveBeenCalled();
    expect(
      await database.db
        .select()
        .from(CommentsTable)
        .where(eq(CommentsTable.rootId, first.id)),
    ).toHaveLength(0);
  });
});
