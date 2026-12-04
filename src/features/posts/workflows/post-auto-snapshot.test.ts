import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  createRevision: vi.fn(),
  log: vi.fn(),
}));
vi.mock("cloudflare:workers", () => ({ WorkflowEntrypoint: class {} }));
vi.mock("@/lib/db", () => ({
  getDb: () => ({ query: { PostsTable: { findFirst: mocks.findFirst } } }),
}));
vi.mock("@/lib/db/schema", () => ({ PostsTable: { id: "post-id" } }));
vi.mock("@/features/posts/services/post-revisions.service", () => ({
  createPostRevision: mocks.createRevision,
  AUTO_SNAPSHOT_MIN_INTERVAL: "2m",
}));
vi.mock("@/features/posts/services/post-auto-snapshot.service", () => ({
  DEFAULT_AUTO_SNAPSHOT_QUIET_WINDOW_SECONDS: 5,
}));
vi.mock("@/features/posts/services/post-auto-snapshot.logging", () => ({
  logPostAutoSnapshot: mocks.log,
}));

import { PostAutoSnapshotWorkflow } from "./post-auto-snapshot";

type Step = Parameters<PostAutoSnapshotWorkflow["run"]>[1];
const startedAt = Date.parse("2026-12-04T10:30:00Z");
const created = { error: null, data: { created: true, revision: { id: 42 } } };

function setup(onSleep?: (name: string) => void) {
  const values = new Map<string, unknown>();
  const names: string[] = [];
  const sleeps: number[] = [];
  const step = {
    async do(name: string, callback: () => Promise<unknown>) {
      names.push(name);
      if (names.length > 40) throw new Error("Workflow did not terminate");
      // Cloudflare persists successful step results. A retry must use a new name
      // to observe the edit that invalidated the previous guarded insert.
      if (!values.has(name)) values.set(name, await callback());
      return values.get(name);
    },
    async sleep(name: string, duration: string | number) {
      names.push(name);
      if (names.length > 40) throw new Error("Workflow did not terminate");
      const milliseconds =
        typeof duration === "number"
          ? duration
          : Number.parseFloat(duration) * 1000;
      sleeps.push(milliseconds);
      vi.setSystemTime(Date.now() + milliseconds);
      onSleep?.(name);
    },
  } as unknown as Step;
  const workflow = Object.assign(
    Object.create(
      PostAutoSnapshotWorkflow.prototype,
    ) as PostAutoSnapshotWorkflow,
    { env: {} },
  );
  const event = {
    payload: { postId: 7, quietWindowSeconds: 5 },
    instanceId: "snapshot-race",
  } as Parameters<PostAutoSnapshotWorkflow["run"]>[0];
  return { names, sleeps, run: () => workflow.run(event, step) };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(startedAt);
  mocks.findFirst.mockReset().mockResolvedValue({
    updatedAt: new Date(startedAt - 60_000),
  });
  mocks.createRevision.mockReset().mockResolvedValue(created);
});
afterEach(() => vi.useRealTimers());

describe("trailing automatic snapshots", () => {
  it("preserves the final edit when CAS loses and the edit cannot enqueue another workflow", async () => {
    let updatedAt = new Date(startedAt - 60_000);
    let savedLatest = false;
    mocks.findFirst.mockImplementation(async () => ({ updatedAt }));
    mocks.createRevision
      .mockImplementationOnce(async () => {
        // This edit is inside the queue's 60-second enqueue throttle.
        updatedAt = new Date(Date.now());
        return { error: { reason: "POST_SAVE_CONFLICT" }, data: null };
      })
      .mockImplementationOnce(async () => {
        expect(Date.now() - updatedAt.getTime()).toBeGreaterThanOrEqual(5000);
        savedLatest = true;
        return created;
      });
    const state = setup();
    await state.run();
    expect(savedLatest).toBe(true);
    expect(mocks.createRevision).toHaveBeenCalledTimes(2);
    expect(mocks.findFirst).toHaveBeenCalledTimes(2);
    expect(new Set(state.names).size).toBe(state.names.length);
    expect(mocks.createRevision.mock.calls[1][1]).toEqual({
      postId: 7,
      reason: "auto",
    });
  });

  it("still honors the two-minute throttle after retrying a concurrent edit", async () => {
    mocks.createRevision
      .mockResolvedValueOnce({
        error: { reason: "POST_SAVE_CONFLICT" },
        data: null,
      })
      .mockResolvedValueOnce({
        error: null,
        data: {
          created: false,
          skipReason: "RATE_LIMITED",
          revision: { id: 41, createdAt: new Date(startedAt) },
        },
      })
      .mockImplementationOnce(async () => {
        expect(Date.now() - startedAt).toBeGreaterThanOrEqual(120_000);
        return created;
      });
    const state = setup();
    await state.run();
    expect(mocks.createRevision).toHaveBeenCalledTimes(3);
    expect(mocks.findFirst).toHaveBeenCalledTimes(3);
    expect(new Set(state.names).size).toBe(state.names.length);
  });

  it("extends the quiet window when the editor changes during the wait", async () => {
    let updatedAt = new Date(startedAt - 60_000);
    mocks.findFirst.mockImplementation(async () => ({ updatedAt }));
    const state = setup((name) => {
      if (name === "wait for editor quiet window 0-0") {
        updatedAt = new Date(Date.now() - 1000);
      }
    });
    await state.run();
    expect(state.sleeps).toEqual([5000, 4000, 5000]);
    expect(mocks.findFirst).toHaveBeenCalledTimes(2);
    expect(mocks.createRevision).toHaveBeenCalledTimes(1);
  });

  it("terminates after the post is removed instead of retrying a permanent error", async () => {
    mocks.createRevision.mockResolvedValue({
      error: { reason: "POST_NOT_FOUND" },
      data: null,
    });
    const state = setup();
    await state.run();
    expect(mocks.createRevision).toHaveBeenCalledTimes(1);
    expect(state.sleeps).toEqual([5000]);
  });

  it("does not retry when the newest state is already represented by a revision", async () => {
    mocks.createRevision.mockResolvedValue({
      error: null,
      data: { created: false, skipReason: "UNCHANGED", revision: { id: 41 } },
    });
    const state = setup();
    await state.run();
    expect(mocks.createRevision).toHaveBeenCalledTimes(1);
    expect(state.sleeps).toEqual([5000]);
  });
});
