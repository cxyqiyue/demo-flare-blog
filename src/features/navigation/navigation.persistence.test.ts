import { createNodeD1 } from "tests/node-d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { user } from "@/lib/db/schema";
import * as repo from "./data/navigation.data";
import type { ImportBookmarksInput } from "./navigation.schema";
import * as service from "./navigation.service";

vi.mock("@/features/cache/cache.service", () => ({
  bumpVersion: vi.fn(async () => {}),
}));
vi.mock("@/features/cache/edge-cache.service", () => ({
  getVersionedJson: vi.fn(),
}));
vi.mock("@/lib/invalidate", () => ({ purgeCDNCache: vi.fn(async () => {}) }));
vi.mock("@/lib/env/server.env", () => ({ serverEnv: (env: Env) => env }));
let storage: ReturnType<typeof createNodeD1>;
const adminA = "navigation-admin-a";
const adminB = "navigation-admin-b";
const root = "navigation-root";
function context(id = adminA) {
  return {
    db: storage.db,
    env: { ADMIN_EMAIL: "root@example.com" },
    session: {
      user: {
        id,
        name: id,
        email: id === root ? "root@example.com" : `${id}@example.com`,
        role: "admin",
      },
    },
    executionCtx: { waitUntil: vi.fn() },
  } as unknown as AdminContext & { executionCtx: ExecutionContext };
}
beforeEach(async () => {
  storage = createNodeD1();
  for (const id of [adminA, adminB, root])
    await storage.db.insert(user).values({
      id,
      name: id,
      email: id === root ? "root@example.com" : `${id}@example.com`,
      role: "admin",
      emailVerified: true,
    });
});
afterEach(() => {
  vi.restoreAllMocks();
  storage.close();
});
async function collection(ownerId: string, includeLegacy = false) {
  return {
    folders: await repo.getAllFolders(storage.db, ownerId, includeLegacy),
    bookmarks: await repo.getAllBookmarks(storage.db, ownerId, includeLegacy),
  };
}
async function seed(ownerId: string | null, name = "Existing") {
  const folder = await repo.insertFolder(storage.db, { ownerId, name });
  const bookmark = await repo.insertBookmark(storage.db, {
    ownerId,
    folderId: folder.id,
    name,
    url: "https://old.example",
  });
  return { folder, bookmark };
}
function observeBindings() {
  const counts: number[] = [];
  const prepare = storage.binding.prepare.bind(storage.binding);
  vi.spyOn(storage.binding, "prepare").mockImplementation((query: string) => {
    const statement = prepare(query);
    const bind = statement.bind.bind(statement);
    statement.bind = (...values: unknown[]) => {
      counts.push(values.length);
      if (values.length > 100)
        throw new Error("D1 bound parameter limit exceeded");
      return bind(...values);
    };
    return statement;
  });
  return counts;
}
describe("navigation default replacement", () => {
  async function engine(
    ownerId: string | null,
    name: string,
    values: { isDefault?: boolean; enabled?: boolean; sortOrder?: number } = {},
  ) {
    return repo.insertSearchEngine(storage.db, {
      ownerId,
      name,
      domain: "search.example",
      urlTemplate: "https://search.example?q={query}",
      ...values,
    });
  }
  it("prefers an enabled fallback by sort order then ID without changing another owner", async () => {
    const source = await engine(adminA, "Current", { isDefault: true });
    await engine(adminA, "Disabled first", { enabled: false, sortOrder: -100 });
    const fallback = await engine(adminA, "Enabled first", { sortOrder: 2 });
    await engine(adminA, "Enabled tied", { sortOrder: 2 });
    await engine(adminA, "Enabled later", { sortOrder: 3 });
    await engine(adminB, "Other default", { isDefault: true });
    const foreign = await repo.getAllSearchEngines(storage.db, adminB);
    const legacy = await repo.getAllSearchEngines(storage.db, null);
    const batch = vi.spyOn(storage.binding, "batch");
    const result = await service.updateSearchEngine(context(), {
      id: source.id,
      isDefault: false,
      name: "Renamed",
    });
    expect(result).toMatchObject({
      error: null,
      data: { id: source.id, name: "Renamed", isDefault: false },
    });
    expect(batch).toHaveBeenCalledOnce();
    expect(batch.mock.calls[0][0]).toHaveLength(2);
    const rows = await repo.getAllSearchEngines(storage.db, adminA);
    expect(rows.filter((row) => row.isDefault).map((row) => row.id)).toEqual([
      fallback.id,
    ]);
    expect(await repo.getAllSearchEngines(storage.db, adminB)).toEqual(foreign);
    expect(await repo.getAllSearchEngines(storage.db, null)).toEqual(legacy);
  });
  it("rejects unsetting the sole engine without applying its other edits", async () => {
    const source = await engine(adminA, "Only", { isDefault: true });
    const result = await service.updateSearchEngine(context(), {
      id: source.id,
      isDefault: false,
      name: "Must not persist",
    });
    expect(result.error?.reason).toBe("LAST_DEFAULT_ENGINE");
    expect(
      await repo.findSearchEngineById(storage.db, source.id, adminA),
    ).toEqual(source);
  });
  it("rolls back the source update if fallback promotion fails", async () => {
    const source = await engine(adminA, "Current", { isDefault: true });
    const fallback = await engine(adminA, "Fallback");
    await storage.binding.exec(
      `CREATE TRIGGER fail_default_promotion BEFORE UPDATE OF is_default ON search_engines WHEN OLD.id = ${fallback.id} AND NEW.is_default = 1 BEGIN SELECT RAISE(ABORT, 'synthetic promotion failure'); END`,
    );
    const before = await repo.getAllSearchEngines(storage.db, adminA);
    await expect(
      service.updateSearchEngine(context(), {
        id: source.id,
        isDefault: false,
        name: "Must roll back",
      }),
    ).rejects.toThrow();
    expect(await repo.getAllSearchEngines(storage.db, adminA)).toEqual(before);
  });
  it("includes legacy candidates only for the super administrator's own scope", async () => {
    await repo.clearDefaultSearchEngine(storage.db, root, true);
    const source = await engine(root, "Root default", { isDefault: true });
    const fallback = await engine(null, "Legacy first", { sortOrder: -100 });
    await engine(root, "Root fallback", { sortOrder: 10 });
    await engine(adminB, "Other default", { isDefault: true });
    const foreign = await repo.getAllSearchEngines(storage.db, adminB);
    const result = await service.updateSearchEngine(context(root), {
      id: source.id,
      isDefault: false,
    });
    expect(result.error).toBeNull();
    expect(
      (await repo.getAllSearchEngines(storage.db, root, true))
        .filter((row) => row.isDefault)
        .map((row) => row.id),
    ).toEqual([fallback.id]);
    expect(await repo.getAllSearchEngines(storage.db, adminB)).toEqual(foreign);
  });
  it("limits an explicit super-administrator target to that owner's candidates", async () => {
    const source = await engine(adminB, "Target default", { isDefault: true });
    const fallback = await engine(adminB, "Target fallback");
    const legacy = await repo.getAllSearchEngines(storage.db, null);
    const result = await service.updateSearchEngine(
      context(root),
      { id: source.id, isDefault: false },
      adminB,
    );
    expect(result.error).toBeNull();
    expect(
      (await repo.getAllSearchEngines(storage.db, adminB))
        .filter((row) => row.isDefault)
        .map((row) => row.id),
    ).toEqual([fallback.id]);
    expect(await repo.getAllSearchEngines(storage.db, null)).toEqual(legacy);
  });
});

describe("navigation runtime update allowlists", () => {
  it.each([
    root,
    adminB,
  ])("cannot transfer own records to %s via payload routing metadata", async (targetOwnerId) => {
    const engine = await repo.insertSearchEngine(storage.db, {
      ownerId: adminA,
      name: "Original",
      urlTemplate: "https://find.example?q={query}",
      domain: "find.example",
    });
    const { folder, bookmark } = await seed(adminA);
    const forbidden = { ownerId: targetOwnerId, createdAt: new Date(0) };
    const results = await Promise.all([
      service.updateSearchEngine(
        context(),
        { ...forbidden, id: engine.id, name: "Renamed engine" },
        targetOwnerId,
      ),
      service.updateFolder(
        context(),
        { ...forbidden, id: folder.id, name: "Renamed folder" },
        targetOwnerId,
      ),
      service.updateBookmark(
        context(),
        { ...forbidden, id: bookmark.id, name: "Renamed bookmark" },
        targetOwnerId,
      ),
    ]);
    for (const result of results) expect(result.error).toBeNull();
    expect(
      await repo.findSearchEngineById(storage.db, engine.id, adminA),
    ).toMatchObject({
      ownerId: adminA,
      name: "Renamed engine",
      createdAt: engine.createdAt,
    });
    expect(
      await repo.findFolderById(storage.db, folder.id, adminA),
    ).toMatchObject({
      ownerId: adminA,
      name: "Renamed folder",
      createdAt: folder.createdAt,
    });
    expect(
      await repo.findBookmarkById(storage.db, bookmark.id, adminA),
    ).toMatchObject({
      ownerId: adminA,
      name: "Renamed bookmark",
      createdAt: bookmark.createdAt,
    });
    expect(
      await repo.findSearchEngineById(storage.db, engine.id, targetOwnerId),
    ).toBeUndefined();
    expect(await collection(targetOwnerId)).toEqual({
      folders: [],
      bookmarks: [],
    });
  });
  it("filters immutable fields even when callers bypass the service", async () => {
    const engine = await repo.insertSearchEngine(storage.db, {
      ownerId: adminA,
      name: "Original",
      urlTemplate: "https://find.example?q={query}",
      domain: "find.example",
    });
    const { folder, bookmark } = await seed(adminA);
    const forbidden = {
      id: 9999,
      ownerId: adminB,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };
    const updated = await Promise.all([
      repo.updateSearchEngine(
        storage.db,
        engine.id,
        { ...forbidden, name: "Engine allowed" },
        adminA,
      ),
      repo.updateFolder(
        storage.db,
        folder.id,
        { ...forbidden, name: "Folder allowed" },
        adminA,
      ),
      repo.updateBookmark(
        storage.db,
        bookmark.id,
        { ...forbidden, name: "Bookmark allowed" },
        adminA,
      ),
    ]);
    for (const [index, row] of updated.entries()) {
      const original = [engine, folder, bookmark][index];
      expect(row).toMatchObject({
        id: original.id,
        ownerId: adminA,
        createdAt: original.createdAt,
      });
      expect(row.updatedAt.getTime()).toBeGreaterThan(0);
    }
    expect(updated.map((row) => row.name)).toEqual([
      "Engine allowed",
      "Folder allowed",
      "Bookmark allowed",
    ]);
    expect(await repo.getAllSearchEngines(storage.db, adminB)).toEqual([]);
    expect(await collection(adminB)).toEqual({ folders: [], bookmarks: [] });
  });
  it("lets root edit the selected owner without reassigning ownership", async () => {
    const { folder } = await seed(adminB);
    const result = await service.updateFolder(
      context(root),
      { id: folder.id, name: "Root edit", ...{ ownerId: root } },
      adminB,
    );
    expect(result.data).toMatchObject({ ownerId: adminB, name: "Root edit" });
    expect(
      (
        await service.updateFolder(
          context(),
          { id: folder.id, name: "Forbidden" },
          adminB,
        )
      ).error?.reason,
    ).toBe("NOT_FOUND");
  });
});
describe("atomic bookmark imports", () => {
  it("imports 2000 rows with one batch and <=100 binds per statement", async () => {
    await seed(adminA);
    const foreign = await seed(adminB);
    const counts = observeBindings();
    const batch = vi.spyOn(storage.binding, "batch");
    const result = await service.importBookmarks(context(), {
      replace: true,
      items: [
        {
          folderName: "中文 imported",
          bookmarks: Array.from({ length: 2000 }, (_, index) => ({
            name: `Bookmark ${index}`,
            url: `https://example.com/${index}/${"a".repeat(100)}`,
          })),
        },
      ],
    });
    expect(result.data).toEqual({ imported: 2000 });
    expect(batch).toHaveBeenCalledOnce();
    expect(Math.max(...counts)).toBeLessThanOrEqual(100);
    expect(batch.mock.calls[0][0].length).toBeGreaterThan(4);
    const actual = await collection(adminA);
    expect(actual.folders).toHaveLength(1);
    expect(actual.bookmarks).toHaveLength(2000);
    expect(
      actual.bookmarks.every(
        (row) =>
          row.folderId === actual.folders[0].id && row.ownerId === adminA,
      ),
    ).toBe(true);
    expect(actual.bookmarks.at(-1)?.sortOrder).toBe(2000);
    expect(await collection(adminB)).toEqual({
      folders: [foreign.folder],
      bookmarks: [foreign.bookmark],
    });
  });
  it.each([
    true,
    false,
  ])("rolls back previous chunks and original rows after a late constraint failure (replace=%s)", async (replace) => {
    await seed(adminA);
    const before = await collection(adminA);
    const batch = vi.spyOn(storage.binding, "batch");
    const bookmarks = Array.from({ length: 1000 }, (_, index) => ({
      name: `New ${index}`,
      url: `https://new.example/${"a".repeat(100)}`,
    }));
    bookmarks.push({
      name: null as unknown as string,
      url: "https://bad.example",
    });
    await expect(
      repo.importBookmarksAtomic(
        storage.db,
        { replace, items: [{ folderName: "New", bookmarks }] },
        adminA,
      ),
    ).rejects.toThrow();
    expect(batch).toHaveBeenCalledOnce();
    expect(batch.mock.calls[0][0].length).toBeGreaterThan(3);
    expect(await collection(adminA)).toEqual(before);
  });
  it("reuses scoped folders, merges repeated names and retains unclassified bookmarks", async () => {
    const { folder, bookmark } = await seed(adminA, "Shared name");
    const foreign = await seed(adminB, "Shared name");
    const count = await repo.importBookmarksAtomic(
      storage.db,
      {
        items: [
          {
            folderName: "Shared name",
            bookmarks: [{ name: "First", url: "https://first.example" }],
          },
          {
            folderName: "Shared name",
            bookmarks: [{ name: "Second", url: "https://second.example" }],
          },
          { folderName: "Empty", bookmarks: [] },
          {
            bookmarks: [{ name: "Unclassified", url: "https://none.example" }],
          },
        ],
      },
      adminA,
    );
    expect(count).toBe(3);
    const actual = await collection(adminA);
    expect(actual.folders).toEqual([folder]);
    expect(actual.bookmarks).toContainEqual(bookmark);
    expect(
      actual.bookmarks
        .filter((row) => row.name === "First" || row.name === "Second")
        .every((row) => row.folderId === folder.id && row.sortOrder === 1),
    ).toBe(true);
    expect(
      actual.bookmarks.find((row) => row.name === "Unclassified")?.folderId,
    ).toBeNull();
    expect(await collection(adminB)).toEqual({
      folders: [foreign.folder],
      bookmarks: [foreign.bookmark],
    });
  });
  it("root replacement includes legacy rows while a normal owner remains isolated", async () => {
    await seed(null, "Legacy");
    await seed(root, "Root");
    const foreign = await seed(adminA);
    await service.importBookmarks(context(root), {
      replace: true,
      items: [
        {
          folderName: "Replacement",
          bookmarks: [{ name: "New", url: "https://new.example" }],
        },
      ],
    });
    expect(
      (await collection(root, true)).folders.map((row) => row.name),
    ).toEqual(["Replacement"]);
    expect(await repo.getAllBookmarks(storage.db, null)).toEqual([]);
    expect(await collection(adminA)).toEqual({
      folders: [foreign.folder],
      bookmarks: [foreign.bookmark],
    });
  });
  it("allows intentional empty replacement and empty append is a no-op", async () => {
    await seed(adminA);
    const before = await collection(adminA);
    expect(
      await repo.importBookmarksAtomic(storage.db, { items: [] }, adminA),
    ).toBe(0);
    expect(await collection(adminA)).toEqual(before);
    expect(
      await repo.importBookmarksAtomic(
        storage.db,
        { replace: true, items: [] },
        adminA,
      ),
    ).toBe(0);
    expect(await collection(adminA)).toEqual({ folders: [], bookmarks: [] });
  });
  it("rejects an oversized single entry before any destructive batch", async () => {
    await seed(adminA);
    const before = await collection(adminA);
    const batch = vi.spyOn(storage.binding, "batch");
    const input: ImportBookmarksInput = {
      replace: true,
      items: [
        {
          bookmarks: [
            { name: "Huge", url: `https://example.com/${"字".repeat(30000)}` },
          ],
        },
      ],
    };
    await expect(
      repo.importBookmarksAtomic(storage.db, input, adminA),
    ).rejects.toThrow("byte limit");
    expect(batch).not.toHaveBeenCalled();
    expect(await collection(adminA)).toEqual(before);
  });
});
