import { eq } from "drizzle-orm";
import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as WorkflowHelpers from "@/features/comments/workflows/helpers";
import { CommentsTable, MomentsTable, user } from "@/lib/db/schema";
import * as CommentService from "./comments.service";
import * as CommentRepo from "./data/comments.data";

let fixture: ReturnType<typeof createNodeD1>;
beforeEach(async () => {
  fixture = createNodeD1();
  await fixture.db.insert(user).values([
    { id: "author", name: "Secret Identity", email: "author@example.com" },
    { id: "recipient", name: "Recipient", email: "recipient@example.com" },
  ]);
  await fixture.db.insert(MomentsTable).values({ id: 1 });
});
afterEach(() => {
  fixture?.close();
  vi.restoreAllMocks();
});
const content = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "UNREVIEWED_SECRET" }],
    },
  ],
};
const env = { ADMIN_EMAIL: "root@example.com" } as Env;
const context = () => ({ db: fixture.db, env });
const manualContext = () => ({
  db: fixture.db,
  env: {
    ...env,
    DOMAIN: "example.com",
    LOCALE: "en",
    BETTER_AUTH_SECRET: "test-secret-test-secret",
    BETTER_AUTH_URL: "https://example.com",
    GITHUB_CLIENT_ID: "test",
    GITHUB_CLIENT_SECRET: "test",
  } as Env,
  executionCtx: {} as ExecutionContext,
});

async function pendingReply(status: "pending" | "verifying" = "pending") {
  const root = await CommentRepo.insertComment(fixture.db, {
    momentId: 1,
    content,
    userId: "recipient",
    status: "published",
  });
  return CommentRepo.insertComment(fixture.db, {
    momentId: 1,
    content,
    userId: "author",
    status,
    rootId: root.id,
    replyToCommentId: root.id,
  });
}

describe("manual moderation compare-and-set", () => {
  it("notifies only the winning concurrent approval", async () => {
    const reply = await pendingReply();
    const notify = vi
      .spyOn(WorkflowHelpers, "sendReplyNotification")
      .mockResolvedValue();
    const update = CommentRepo.updateComment;
    let arrived = 0;
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(CommentRepo, "updateComment").mockImplementation(
      async (...args) => {
        // Both requests must have read pending before either SQL update executes.
        if (++arrived === 2) release();
        await barrier;
        return update(...args);
      },
    );

    const results = await Promise.all([
      CommentService.moderateComment(manualContext(), {
        id: reply.id,
        status: "published",
      }),
      CommentService.moderateComment(manualContext(), {
        id: reply.id,
        status: "published",
      }),
    ]);
    expect(
      results.every(
        (result) => !result.error && result.data?.status === "published",
      ),
    ).toBe(true);
    expect(notify).toHaveBeenCalledOnce();
  });

  it.each([
    "blocked",
    "deleted",
  ] as const)("preserves a later %s decision without notifying", async (status) => {
    const reply = await pendingReply("verifying");
    const notify = vi
      .spyOn(WorkflowHelpers, "sendReplyNotification")
      .mockResolvedValue();
    const update = CommentRepo.updateComment;
    vi.spyOn(CommentRepo, "updateComment").mockImplementationOnce(
      async (...args) => {
        if (status === "blocked") {
          await CommentService.updateCommentStatus(
            context(),
            reply.id,
            status,
            "later AI verdict",
          );
        } else {
          await update(fixture.db, reply.id, { status });
        }
        return update(...args);
      },
    );

    const result = await CommentService.moderateComment(manualContext(), {
      id: reply.id,
      status: "published",
    });
    expect(result.data?.status).toBe(status);
    expect(
      (await CommentRepo.findCommentById(fixture.db, reply.id))?.status,
    ).toBe(status);
    expect(notify).not.toHaveBeenCalled();
  });

  it("returns not-found after a concurrent hard deletion", async () => {
    const reply = await pendingReply();
    const notify = vi
      .spyOn(WorkflowHelpers, "sendReplyNotification")
      .mockResolvedValue();
    const update = CommentRepo.updateComment;
    vi.spyOn(CommentRepo, "updateComment").mockImplementationOnce(
      async (...args) => {
        await fixture.db
          .delete(CommentsTable)
          .where(eq(CommentsTable.id, reply.id));
        return update(...args);
      },
    );
    const result = await CommentService.moderateComment(manualContext(), {
      id: reply.id,
      status: "published",
    });
    expect(result.error?.reason).toBe("COMMENT_NOT_FOUND");
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("public Comment tombstones and moderation CAS over real SQL", () => {
  it("keeps thread IDs/counts but redacts deleted root/reply bodies, author and AI reason", async () => {
    const root = await CommentRepo.insertComment(fixture.db, {
      momentId: 1,
      content,
      userId: "author",
      status: "deleted",
      aiReason: "PRIVATE_REASON",
    });
    const reply = await CommentRepo.insertComment(fixture.db, {
      momentId: 1,
      content,
      userId: "author",
      status: "deleted",
      rootId: root.id,
      replyToCommentId: root.id,
      aiReason: "PRIVATE_REASON",
    });
    for (const viewerId of [undefined, "author", "someone-else"]) {
      const roots = await CommentService.getRootCommentsByTarget(context(), {
        momentId: 1,
        viewerId,
      });
      const replies = await CommentService.getRepliesByRootId(context(), {
        momentId: 1,
        rootId: root.id,
        viewerId,
      });
      expect(roots.total).toBe(1);
      expect(replies.total).toBe(1);
      expect(roots.items[0]).toMatchObject({
        id: root.id,
        status: "deleted",
        userId: null,
        user: null,
        aiReason: null,
        replyCount: 1,
      });
      expect(replies.items[0]).toMatchObject({
        id: reply.id,
        status: "deleted",
        userId: null,
        user: null,
        aiReason: null,
        replyTo: null,
      });
      expect(JSON.stringify({ roots, replies })).not.toMatch(
        /UNREVIEWED_SECRET|PRIVATE_REASON|Secret Identity/,
      );
    }
  });
  it.each([
    "deleted",
    "blocked",
    "pending",
    "published",
  ] as const)("does not overwrite a later %s decision", async (status) => {
    const comment = await CommentRepo.insertComment(fixture.db, {
      content,
      userId: "author",
      status: "verifying",
    });
    // The AI read happened before this later user/admin transition.
    await CommentRepo.updateComment(fixture.db, comment.id, { status });
    expect(
      await CommentService.updateCommentStatus(
        context(),
        comment.id,
        "published",
        "stale approval",
      ),
    ).toBeUndefined();
    expect(
      (
        await fixture.db
          .select()
          .from(CommentsTable)
          .where(eq(CommentsTable.id, comment.id))
      )[0],
    ).toMatchObject({ status, aiReason: null });
  });
  it("lets exactly one concurrent moderation verdict win", async () => {
    const comment = await CommentRepo.insertComment(fixture.db, {
      content,
      userId: "author",
      status: "verifying",
    });
    const results = await Promise.all([
      CommentService.updateCommentStatus(
        context(),
        comment.id,
        "published",
        "approve",
      ),
      CommentService.updateCommentStatus(
        context(),
        comment.id,
        "blocked",
        "block",
      ),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});
