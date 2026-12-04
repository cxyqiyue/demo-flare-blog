import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNodeD1 } from "../../../tests/node-d1";
import * as RevisionRepo from "./data/post-revisions.data";
import * as PostRepo from "./data/posts.data";
import * as RevisionService from "./services/post-revisions.service";

let storage: ReturnType<typeof createNodeD1>;
let now: number;
const env = {
  ADMIN_EMAIL: "admin@revision.example",
  BETTER_AUTH_SECRET: "revision-clock-fixture-secret-at-least-32-characters",
  BETTER_AUTH_URL: "https://revision.example",
  GITHUB_CLIENT_ID: "clock-test",
  GITHUB_CLIENT_SECRET: "clock-test",
  DOMAIN: "revision.example",
  ENVIRONMENT: "test",
} as Env;

beforeEach(() => {
  storage = createNodeD1();
  now = Date.UTC(2035, 0, 1, 12, 0, 0, 789);
  vi.spyOn(Date, "now").mockImplementation(() => now);
});
afterEach(() => {
  vi.restoreAllMocks();
  storage.close();
});

async function fixture() {
  const post = await PostRepo.insertPost(storage.db, {
    title: "Earlier state",
    slug: "revision-clock",
    contentJson: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Earlier body" }],
        },
      ],
    },
  });
  return { post, context: { db: storage.db, env } };
}

function data<T>(result: { data: T; error: unknown }): NonNullable<T> {
  expect(result.error).toBeNull();
  expect(result.data).not.toBeNull();
  return result.data!;
}

describe("revision timestamps and auto-snapshot interval use the same clock", () => {
  it("records the application clock with the schema's second precision", async () => {
    const { post, context } = await fixture();
    const result = data(
      await RevisionService.createPostRevision(context, {
        postId: post.id,
        reason: "auto",
      }),
    );
    expect(result.created).toBe(true);
    expect(result.revision?.createdAt.getTime()).toBe(
      Math.floor(now / 1000) * 1000,
    );
    const persisted = await RevisionRepo.findLatestPostRevision(
      storage.db,
      post.id,
    );
    expect(persisted?.createdAt.getTime()).toBe(Math.floor(now / 1000) * 1000);
  });

  it("keeps the two-minute interval when the database wall clock differs", async () => {
    const { post, context } = await fixture();
    const first = data(
      await RevisionService.createPostRevision(context, {
        postId: post.id,
        reason: "auto",
      }),
    );
    const current = (await PostRepo.findPostById(storage.db, post.id))!;
    const updated = await PostRepo.updatePost(
      storage.db,
      post.id,
      { title: "Latest state" },
      {
        authorId: current.authorId,
        generation: current.publicationGeneration,
        saveToken: current.saveToken,
      },
    );
    expect(updated).not.toBeNull();

    now += 5_000;
    const early = data(
      await RevisionService.createPostRevision(context, {
        postId: post.id,
        reason: "auto",
      }),
    );
    expect(early.created).toBe(false);
    expect(early.skipReason).toBe("RATE_LIMITED");
    expect(early.revision?.id).toBe(first.revision?.id);
    expect(
      await RevisionRepo.listPostRevisions(storage.db, post.id),
    ).toHaveLength(1);

    now += 115_000;
    const trailing = data(
      await RevisionService.createPostRevision(context, {
        postId: post.id,
        reason: "auto",
      }),
    );
    expect(trailing.created).toBe(true);
    expect(trailing.revision?.snapshotJson.title).toBe("Latest state");
    expect(
      trailing.revision!.createdAt.getTime() -
        first.revision!.createdAt.getTime(),
    ).toBe(120_000);
    expect(
      await RevisionRepo.listPostRevisions(storage.db, post.id),
    ).toHaveLength(2);
  });
});
