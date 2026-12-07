import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type AutomationIdentity,
  AutomationStore,
} from "@/features/agent-api/automation";
import * as PostRepo from "@/features/posts/data/posts.data";
import { PostsTable, SkillsTable, user } from "@/lib/db/schema";
import { deleteSkill } from "./skills.service";

let storage: ReturnType<typeof createNodeD1>;
const updatedAt = new Date("2020-01-02T03:04:05Z");
const context = () => ({ db: storage.db }) as DbContext;
const posts = () => storage.db.select().from(PostsTable).orderBy(PostsTable.id);
const skills = () =>
  storage.db.select().from(SkillsTable).orderBy(SkillsTable.id);

beforeEach(async () => {
  storage = createNodeD1();
  await storage.db.insert(user).values({
    id: "owner",
    name: "Owner",
    email: "owner@example.test",
  });
  await storage.db.insert(SkillsTable).values([
    { id: 1, name: "Removed skill" },
    { id: 2, name: "Other skill" },
  ]);
  await storage.db.insert(PostsTable).values([
    {
      id: 1,
      title: "Draft",
      slug: "skill-draft",
      authorId: "owner",
      skillId: 1,
      saveToken: "draft-before",
      updatedAt,
    },
    {
      id: 2,
      title: "Published",
      slug: "skill-published",
      status: "published",
      authorId: "owner",
      skillId: 1,
      saveToken: "published-before",
      updatedAt,
    },
    {
      id: 3,
      title: "Other skill",
      slug: "skill-other",
      skillId: 2,
      saveToken: "other-before",
      updatedAt,
    },
    {
      id: 4,
      title: "No skill",
      slug: "skill-none",
      skillId: null,
      saveToken: "none-before",
      updatedAt,
    },
  ]);
});
afterEach(() => storage.close());

describe("writing skill deletion on real SQLite / D1 batches", () => {
  it("detaches only associated Posts with independent new tokens and unchanged sort times", async () => {
    const before = await posts();
    expect(await deleteSkill(context(), { id: 1 })).toMatchObject({
      data: { success: true },
      error: null,
    });
    const after = await posts();
    for (const index of [0, 1]) {
      expect(after[index]).toEqual({
        ...before[index],
        skillId: null,
        saveToken: expect.stringMatching(/^[a-f0-9]{32}$/),
      });
      expect(after[index].saveToken).not.toBe(before[index].saveToken);
    }
    expect(after[0].saveToken).not.toBe(after[1].saveToken);
    expect(after.slice(2)).toEqual(before.slice(2));
    expect((await skills()).map((skill) => skill.id)).toEqual([2]);
  });

  it("invalidates old save tokens and action approvals until the new state is reviewed", async () => {
    const now = Date.now();
    await storage.binding
      .prepare(
        `INSERT INTO agent_api_keys (id, owner_id, name, prefix, secret_hash, scopes, request_id, created_at, expires_at)
       VALUES ('skill-key', 'owner', 'Skill test', 'afk_test', 'not-a-secret', '["posts:read","posts:write"]', ?, ?, ?)`,
      )
      .bind(crypto.randomUUID(), now, now + 86400000)
      .run();
    const automation = new AutomationStore(storage.binding, () => now);
    const policy = await automation.setMode("api", 0);
    await automation.bind("key", "skill-key", policy);
    const identity: AutomationIdentity = {
      ownerId: "owner",
      keyId: "skill-key",
      mode: "api",
      generation: policy.generation,
    };
    const before = (await posts())[0];
    const grant = await automation.approve(identity, {
      postId: before.id,
      saveToken: before.saveToken,
      action: "update",
    });

    await deleteSkill(context(), { id: 1 });
    const detached = (await posts())[0];
    const expected = {
      authorId: before.authorId,
      generation: before.publicationGeneration,
      saveToken: before.saveToken,
    };
    expect(
      await PostRepo.updatePost(
        storage.db,
        before.id,
        { title: "Stale edit" },
        expected,
      ),
    ).toBeNull();
    await expect(
      automation.authorizeWrite(identity, {
        postId: before.id,
        action: "update",
        saveToken: before.saveToken,
        approvalId: grant.id,
      }),
    ).rejects.toMatchObject({ code: "SAVE_TOKEN_CONFLICT" });
    await expect(
      automation.authorizeWrite(identity, {
        postId: before.id,
        action: "update",
        saveToken: detached.saveToken,
        approvalId: grant.id,
      }),
    ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });
    const freshGrant = await automation.approve(identity, {
      postId: before.id,
      action: "update",
      saveToken: detached.saveToken,
    });
    await automation.authorizeWrite(identity, {
      postId: before.id,
      action: "update",
      saveToken: detached.saveToken,
      approvalId: freshGrant.id,
    });
    const saved = await PostRepo.updatePost(
      storage.db,
      before.id,
      { title: "Reviewed edit" },
      {
        ...expected,
        saveToken: detached.saveToken,
      },
    );
    expect(saved).toMatchObject({ title: "Reviewed edit", skillId: null });
  });

  it("rolls back detach and token changes when the skill delete fails", async () => {
    const before = { posts: await posts(), skills: await skills() };
    await storage.binding.exec(
      "CREATE TRIGGER reject_skill_delete BEFORE DELETE ON skills WHEN OLD.id = 1 BEGIN SELECT RAISE(ABORT, 'synthetic skill delete failure'); END;",
    );
    await expect(deleteSkill(context(), { id: 1 })).rejects.toThrow(
      "synthetic skill delete failure",
    );
    expect({ posts: await posts(), skills: await skills() }).toEqual(before);
    await storage.binding.exec("DROP TRIGGER reject_skill_delete");
    await deleteSkill(context(), { id: 1 });
    expect((await posts())[0].skillId).toBeNull();
    expect((await skills()).map((skill) => skill.id)).toEqual([2]);
  });

  it("does not touch Posts when the skill no longer exists", async () => {
    const before = await posts();
    expect(await deleteSkill(context(), { id: 999 })).toMatchObject({
      error: { reason: "SKILL_NOT_FOUND" },
    });
    expect(await posts()).toEqual(before);
  });
});
