import {
  createAdminTestContext,
  createMockSession,
  seedUser,
  testRequest,
} from "tests/test-utils";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "@/lib/hono";
import * as NavigationService from "./navigation.service";

describe("NavigationService", () => {
  let adminContext: ReturnType<typeof createAdminTestContext>;

  beforeEach(async () => {
    adminContext = createAdminTestContext();
    // 导航归 admin 账号所有（owner_id 外键），需先存在对应 user
    await seedUser(adminContext.db, {
      id: "admin-user-id",
      name: "Admin User",
      email: "admin@example.com",
      emailVerified: true,
      role: "admin",
    });
  });

  describe("Public Data", () => {
    it("should return seeded search engines with Bing as default", async () => {
      const data =
        await NavigationService.getNavigationPublicData(adminContext);

      expect(data.engines.length).toBeGreaterThanOrEqual(11);
      const bing = data.engines.find(
        (engine) => engine.domain === "www.bing.com",
      );
      expect(bing).toBeDefined();
      expect(bing?.isDefault).toBe(true);
    });

    it("should only return enabled search engines", async () => {
      const engine = await NavigationService.createSearchEngine(adminContext, {
        name: "Disabled Engine",
        urlTemplate: "https://disabled.example.com/?q={query}",
        domain: "disabled.example.com",
        enabled: false,
      });
      expect(engine.data).toBeDefined();

      const data =
        await NavigationService.getNavigationPublicData(adminContext);
      expect(
        data.engines.find((e) => e.domain === "disabled.example.com"),
      ).toBeUndefined();
    });

    it("should never expose folders or bookmarks to the public", async () => {
      await NavigationService.createFolder(adminContext, { name: "Secret" });
      await NavigationService.createBookmark(adminContext, {
        name: "Secret Bookmark",
        url: "https://secret.example.com",
      });

      const data =
        await NavigationService.getNavigationPublicData(adminContext);
      expect("folders" in data).toBe(false);
      expect("bookmarks" in data).toBe(false);
    });
  });

  describe("Admin Data", () => {
    it("should return all engines including disabled ones", async () => {
      await NavigationService.createSearchEngine(adminContext, {
        name: "Disabled Engine",
        urlTemplate: "https://disabled.example.com/?q={query}",
        domain: "disabled.example.com",
        enabled: false,
      });

      const data = await NavigationService.getAdminNavigationData(adminContext);
      const disabled = data.engines.find(
        (engine) => engine.domain === "disabled.example.com",
      );
      expect(disabled).toBeDefined();
      expect(disabled?.enabled).toBe(false);
    });

    it("should return folders and bookmarks", async () => {
      const folder = await NavigationService.createFolder(adminContext, {
        name: "Dev Tools",
      });
      await NavigationService.createBookmark(adminContext, {
        name: "GitHub",
        url: "https://github.com",
        folderId: folder.data!.id,
      });

      const data = await NavigationService.getAdminNavigationData(adminContext);
      const devFolder = data.folders.find((f) => f.name === "Dev Tools");
      expect(devFolder?.bookmarkCount).toBe(1);
      expect(data.bookmarks).toHaveLength(1);
      expect(data.bookmarks[0].name).toBe("GitHub");
    });
  });

  describe("Search Engines", () => {
    it("should create a search engine", async () => {
      const result = await NavigationService.createSearchEngine(adminContext, {
        name: "Test Engine",
        urlTemplate: "https://test.com/?q={query}",
        domain: "test.com",
      });

      expect(result.data?.name).toBe("Test Engine");
      expect(result.data?.isDefault).toBe(false);
    });

    it("should set the default engine and clear the previous one", async () => {
      const created = await NavigationService.createSearchEngine(adminContext, {
        name: "New Default",
        urlTemplate: "https://newdefault.com/?q={query}",
        domain: "newdefault.com",
      });

      const result = await NavigationService.setDefaultSearchEngine(
        adminContext,
        {
          id: created.data!.id,
        },
      );
      expect(result.data?.isDefault).toBe(true);

      const data =
        await NavigationService.getNavigationPublicData(adminContext);
      const defaults = data.engines.filter((engine) => engine.isDefault);
      expect(defaults).toHaveLength(1);
      expect(defaults[0].domain).toBe("newdefault.com");
    });

    it("should partially update a search engine", async () => {
      const created = await NavigationService.createSearchEngine(adminContext, {
        name: "Original",
        urlTemplate: "https://original.com/?q={query}",
        domain: "original.com",
      });

      const updated = await NavigationService.updateSearchEngine(adminContext, {
        id: created.data!.id,
        name: "Renamed",
        enabled: false,
      });

      expect(updated.data?.name).toBe("Renamed");
      expect(updated.data?.enabled).toBe(false);
      expect(updated.data?.urlTemplate).toBe("https://original.com/?q={query}");
    });

    it("should promote the first remaining engine when default is deleted", async () => {
      const created = await NavigationService.createSearchEngine(adminContext, {
        name: "Temp Default",
        urlTemplate: "https://tempdefault.com/?q={query}",
        domain: "tempdefault.com",
        isDefault: true,
      });

      const result = await NavigationService.deleteSearchEngine(adminContext, {
        id: created.data!.id,
      });
      expect(result.data?.success).toBe(true);

      const data =
        await NavigationService.getNavigationPublicData(adminContext);
      const defaults = data.engines.filter((engine) => engine.isDefault);
      expect(defaults).toHaveLength(1);
    });

    it("should return NOT_FOUND for deleting a non-existent engine", async () => {
      const result = await NavigationService.deleteSearchEngine(adminContext, {
        id: 999999,
      });
      expect(result.error?.reason).toBe("NOT_FOUND");
    });

    it("should refuse to unset default when it is the only engine", async () => {
      // Delete all seeded engines first
      const data = await NavigationService.getAdminNavigationData(adminContext);
      for (const engine of data.engines) {
        await NavigationService.deleteSearchEngine(adminContext, {
          id: engine.id,
        });
      }

      const only = await NavigationService.createSearchEngine(adminContext, {
        name: "Only One",
        urlTemplate: "https://onlyone.com/?q={query}",
        domain: "onlyone.com",
      });
      expect(only.data?.isDefault).toBe(true);

      const result = await NavigationService.updateSearchEngine(adminContext, {
        id: only.data!.id,
        isDefault: false,
      });
      expect(result.error?.reason).toBe("LAST_DEFAULT_ENGINE");
    });
  });

  describe("Folders & Bookmarks", () => {
    it("should create folder and bookmark with folder count", async () => {
      const folder = await NavigationService.createFolder(adminContext, {
        name: "Dev Tools",
      });
      const bookmark = await NavigationService.createBookmark(adminContext, {
        name: "GitHub",
        url: "https://github.com",
        folderId: folder.data!.id,
      });

      expect(bookmark.data?.name).toBe("GitHub");

      const data = await NavigationService.getAdminNavigationData(adminContext);
      const devFolder = data.folders.find((f) => f.name === "Dev Tools");
      expect(devFolder?.bookmarkCount).toBe(1);
      expect(data.bookmarks).toHaveLength(1);
      expect(data.bookmarks[0].folderId).toBe(folder.data!.id);
    });

    it("should update folder and bookmark", async () => {
      const folder = await NavigationService.createFolder(adminContext, {
        name: "Old Name",
      });
      const bookmark = await NavigationService.createBookmark(adminContext, {
        name: "Old Bookmark",
        url: "https://old.com",
        folderId: folder.data!.id,
      });

      const updatedFolder = await NavigationService.updateFolder(adminContext, {
        id: folder.data!.id,
        name: "New Name",
      });
      const updatedBookmark = await NavigationService.updateBookmark(
        adminContext,
        {
          id: bookmark.data!.id,
          name: "New Bookmark",
          url: "https://new.com",
        },
      );

      expect(updatedFolder.data?.name).toBe("New Name");
      expect(updatedBookmark.data?.name).toBe("New Bookmark");
      expect(updatedBookmark.data?.url).toBe("https://new.com");
    });

    it("should delete a bookmark", async () => {
      const bookmark = await NavigationService.createBookmark(adminContext, {
        name: "To Delete",
        url: "https://todelete.com",
      });

      const result = await NavigationService.deleteBookmark(adminContext, {
        id: bookmark.data!.id,
      });
      expect(result.data?.success).toBe(true);

      const data = await NavigationService.getAdminNavigationData(adminContext);
      expect(data.bookmarks).toHaveLength(0);
    });

    it("should delete a folder and cascade its bookmarks", async () => {
      const folder = await NavigationService.createFolder(adminContext, {
        name: "Doomed",
      });
      await NavigationService.createBookmark(adminContext, {
        name: "Inside",
        url: "https://inside.com",
        folderId: folder.data!.id,
      });

      const result = await NavigationService.deleteFolder(adminContext, {
        id: folder.data!.id,
      });
      expect(result.data?.success).toBe(true);

      const data = await NavigationService.getAdminNavigationData(adminContext);
      expect(
        data.folders.find((f) => f.id === folder.data!.id),
      ).toBeUndefined();
      expect(data.bookmarks).toHaveLength(0);
    });
  });

  describe("Batch Delete", () => {
    it("should delete multiple bookmarks at once", async () => {
      const ids = [];
      for (let i = 0; i < 3; i++) {
        const result = await NavigationService.createBookmark(adminContext, {
          name: `Bookmark ${i}`,
          url: `https://site${i}.com`,
        });
        ids.push(result.data!.id);
      }

      const result = await NavigationService.deleteBookmarks(adminContext, {
        ids: [ids[0], ids[2]],
      });
      expect(result.data?.deleted).toBe(2);

      const data = await NavigationService.getAdminNavigationData(adminContext);
      expect(data.bookmarks).toHaveLength(1);
      expect(data.bookmarks[0].id).toBe(ids[1]);
    });

    it("should delete multiple folders and cascade their bookmarks", async () => {
      const folderIds = [];
      for (let i = 0; i < 2; i++) {
        const folder = await NavigationService.createFolder(adminContext, {
          name: `Folder ${i}`,
        });
        folderIds.push(folder.data!.id);
        await NavigationService.createBookmark(adminContext, {
          name: `Bookmark ${i}`,
          url: `https://folder${i}.com`,
          folderId: folder.data!.id,
        });
      }
      await NavigationService.createBookmark(adminContext, {
        name: "Uncategorized",
        url: "https://loose.com",
      });

      const result = await NavigationService.deleteFolders(adminContext, {
        ids: folderIds,
      });
      expect(result.data?.deleted).toBe(2);

      const data = await NavigationService.getAdminNavigationData(adminContext);
      expect(data.folders).toHaveLength(0);
      expect(data.bookmarks).toHaveLength(1);
      expect(data.bookmarks[0].name).toBe("Uncategorized");
    });
  });

  describe("Import", () => {
    it("should import bookmarks grouped into folders", async () => {
      const result = await NavigationService.importBookmarks(adminContext, {
        items: [
          {
            folderName: "News",
            bookmarks: [
              { name: "BBC", url: "https://www.bbc.com" },
              { name: "CNN", url: "https://www.cnn.com" },
            ],
          },
          {
            bookmarks: [{ name: "GitHub", url: "https://github.com" }],
          },
        ],
        replace: false,
      });

      expect(result.data?.imported).toBe(3);

      const data = await NavigationService.getAdminNavigationData(adminContext);
      const news = data.folders.find((f) => f.name === "News");
      expect(news?.bookmarkCount).toBe(2);
      expect(data.bookmarks.some((b) => b.folderId === null)).toBe(true);
    });

    it("should not create duplicate folders when folder name already exists", async () => {
      const folder = await NavigationService.createFolder(adminContext, {
        name: "Existing",
      });

      await NavigationService.importBookmarks(adminContext, {
        items: [
          {
            folderName: "Existing",
            bookmarks: [{ name: "Site", url: "https://site.com" }],
          },
        ],
        replace: false,
      });

      const data = await NavigationService.getAdminNavigationData(adminContext);
      const existing = data.folders.filter((f) => f.name === "Existing");
      expect(existing).toHaveLength(1);
      expect(existing[0].id).toBe(folder.data!.id);
      expect(existing[0].bookmarkCount).toBe(1);
    });

    it("should replace all existing data when replace is true", async () => {
      await NavigationService.createFolder(adminContext, {
        name: "Old Folder",
      });
      await NavigationService.createBookmark(adminContext, {
        name: "Old Bookmark",
        url: "https://old.com",
      });

      await NavigationService.importBookmarks(adminContext, {
        items: [
          {
            folderName: "Fresh",
            bookmarks: [{ name: "Fresh", url: "https://fresh.com" }],
          },
        ],
        replace: true,
      });

      const data = await NavigationService.getAdminNavigationData(adminContext);
      expect(data.folders).toHaveLength(1);
      expect(data.folders[0].name).toBe("Fresh");
      expect(data.bookmarks).toHaveLength(1);
      expect(data.bookmarks[0].name).toBe("Fresh");
    });
  });
});

describe("Navigation owner scopes", () => {
  let superAdmin: ReturnType<typeof createAdminTestContext>;

  const memberSession = (id: string, email: string) =>
    createMockSession({
      user: { id, name: "Member Admin", email, role: "admin" },
    });

  beforeEach(async () => {
    superAdmin = createAdminTestContext();
    await seedUser(superAdmin.db, {
      id: "navigation-owner-member",
      name: "Member Admin",
      email: "navigation-member@example.com",
      emailVerified: true,
      role: "admin",
    });
    await seedUser(superAdmin.db, {
      id: "navigation-owner-foreign",
      name: "Foreign Admin",
      email: "navigation-foreign@example.com",
      emailVerified: true,
      role: "admin",
    });
  });

  it("keeps read, write, and replace-import scoped to an ordinary admin despite a supplied owner ID", async () => {
    const member = createAdminTestContext({
      session: memberSession(
        "navigation-owner-member",
        "navigation-member@example.com",
      ),
    });
    const foreignOwnerId = "navigation-owner-foreign";
    const foreignEngine = await NavigationService.createSearchEngine(
      superAdmin,
      {
        name: "Foreign engine",
        urlTemplate: "https://foreign.example/?q={query}",
        domain: "foreign.example",
        isDefault: true,
      },
      foreignOwnerId,
    );
    const foreignFolder = await NavigationService.createFolder(
      superAdmin,
      { name: "Foreign folder" },
      foreignOwnerId,
    );
    const foreignBookmark = await NavigationService.createBookmark(
      superAdmin,
      {
        name: "Foreign bookmark",
        url: "https://foreign.example/bookmark",
        folderId: foreignFolder.data!.id,
      },
      foreignOwnerId,
    );
    const memberBookmark = await NavigationService.createBookmark(member, {
      name: "Member bookmark",
      url: "https://member.example/bookmark",
    });

    const readAttempt = await NavigationService.getAdminNavigationData(
      member,
      foreignOwnerId,
    );
    expect(
      readAttempt.engines.some((item) => item.id === foreignEngine.data!.id),
    ).toBe(false);
    expect(
      readAttempt.folders.some((item) => item.id === foreignFolder.data!.id),
    ).toBe(false);
    expect(
      readAttempt.bookmarks.some(
        (item) => item.id === foreignBookmark.data!.id,
      ),
    ).toBe(false);

    expect(
      (
        await NavigationService.updateSearchEngine(
          member,
          { id: foreignEngine.data!.id, name: "Hijacked" },
          foreignOwnerId,
        )
      ).error?.reason,
    ).toBe("NOT_FOUND");
    expect(
      (
        await NavigationService.updateFolder(
          member,
          { id: foreignFolder.data!.id, name: "Hijacked" },
          foreignOwnerId,
        )
      ).error?.reason,
    ).toBe("NOT_FOUND");
    expect(
      (
        await NavigationService.deleteBookmark(
          member,
          { id: foreignBookmark.data!.id },
          foreignOwnerId,
        )
      ).error?.reason,
    ).toBe("NOT_FOUND");
    expect(
      (
        await NavigationService.updateBookmark(
          member,
          { id: memberBookmark.data!.id, folderId: foreignFolder.data!.id },
          foreignOwnerId,
        )
      ).error?.reason,
    ).toBe("FOLDER_NOT_FOUND");

    const importResult = await NavigationService.importBookmarks(
      member,
      {
        replace: true,
        items: [
          {
            folderName: "Member import",
            bookmarks: [
              { name: "Imported", url: "https://member.example/imported" },
            ],
          },
        ],
      },
      foreignOwnerId,
    );
    expect(importResult.data?.imported).toBe(1);
    const memberAfterImport =
      await NavigationService.getAdminNavigationData(member);
    expect(memberAfterImport.bookmarks.map((item) => item.name)).toEqual([
      "Imported",
    ]);

    const foreignAfterImport = await NavigationService.getAdminNavigationData(
      superAdmin,
      foreignOwnerId,
    );
    expect(
      foreignAfterImport.engines.some(
        (item) => item.id === foreignEngine.data!.id,
      ),
    ).toBe(true);
    expect(
      foreignAfterImport.folders.some(
        (item) => item.id === foreignFolder.data!.id,
      ),
    ).toBe(true);
    expect(
      foreignAfterImport.bookmarks.some(
        (item) => item.id === foreignBookmark.data!.id,
      ),
    ).toBe(true);
  });

  it("allows one default search engine per owner while retaining the legacy default", async () => {
    const member = createAdminTestContext({
      session: memberSession(
        "navigation-owner-member",
        "navigation-member@example.com",
      ),
    });
    const foreignOwnerId = "navigation-owner-foreign";
    const foreignEngine = await NavigationService.createSearchEngine(
      superAdmin,
      {
        name: "Foreign default",
        urlTemplate: "https://foreign-default.example/?q={query}",
        domain: "foreign-default.example",
        isDefault: true,
      },
      foreignOwnerId,
    );
    const memberEngine = await NavigationService.createSearchEngine(member, {
      name: "Member default",
      urlTemplate: "https://member-default.example/?q={query}",
      domain: "member-default.example",
    });

    const foreignData = await NavigationService.getAdminNavigationData(
      superAdmin,
      foreignOwnerId,
    );
    const memberData = await NavigationService.getAdminNavigationData(member);
    const legacyData =
      await NavigationService.getAdminNavigationData(superAdmin);
    expect(
      foreignData.engines
        .filter((item) => item.isDefault)
        .map((item) => item.id),
    ).toEqual([foreignEngine.data!.id]);
    expect(
      memberData.engines
        .filter((item) => item.isDefault)
        .map((item) => item.id),
    ).toEqual([memberEngine.data!.id]);
    expect(legacyData.engines.some((item) => item.isDefault)).toBe(true);
  });

  it("does not list other administrators in the regular-admin owner picker", async () => {
    const member = createAdminTestContext({
      session: memberSession(
        "navigation-owner-member",
        "navigation-member@example.com",
      ),
    });
    expect(await NavigationService.getNavigationOwnerAccounts(member)).toEqual([
      {
        id: "navigation-owner-member",
        name: "Member Admin",
        email: "navigation-member@example.com",
      },
    ]);
  });
});

describe("First-login Navigation seeding", () => {
  let ctx: ReturnType<typeof createAdminTestContext>;
  const memberSession = (id: string, email: string, role: string | null) =>
    createMockSession({
      user: {
        id,
        name: "Member Admin",
        email,
        emailVerified: true,
        role: role as "admin" | null,
      },
    });
  const adminDataFor = (session: ReturnType<typeof createMockSession>) =>
    NavigationService.getAdminNavigationData(
      createAdminTestContext({ session }),
    );

  beforeEach(() => {
    ctx = createAdminTestContext();
    // 超管：测试环境 ADMIN_EMAIL = admin@example.com
  });

  it("copies super admin's search engines (but not bookmarks) to a brand-new admin", async () => {
    await seedUser(ctx.db, {
      id: "super-admin",
      name: "Super Admin",
      email: "admin@example.com",
      emailVerified: true,
      role: "admin",
    });
    await seedUser(ctx.db, {
      id: "member-admin",
      name: "Member Admin",
      email: "member@example.com",
      emailVerified: true,
      role: "admin",
    });

    const superAdminSource = await adminDataFor(
      createMockSession({
        user: {
          id: "admin-user-id",
          name: "Admin User",
          email: "admin@example.com",
          emailVerified: true,
          role: "admin",
        },
      }),
    );
    expect(superAdminSource.engines.length).toBeGreaterThanOrEqual(11);

    await NavigationService.seedAdminNavigationOnFirstLogin(
      { db: ctx.db, env: ctx.env },
      "member-admin",
    );

    const data = await adminDataFor(
      memberSession("member-admin", "member@example.com", "admin"),
    );
    expect(data.engines.length).toBe(superAdminSource.engines.length);
    expect(data.bookmarks).toHaveLength(0);
    expect(data.folders).toHaveLength(0);

    // 默认引擎按 owner 独立唯一，首次登录副本保留超管当前默认项
    const defaults = data.engines.filter((engine) => engine.isDefault);
    expect(defaults).toHaveLength(1);
    expect(defaults[0].domain).toBe(
      superAdminSource.engines.find((engine) => engine.isDefault)?.domain,
    );
  });

  it("is idempotent and does not duplicate engines on subsequent logins", async () => {
    await seedUser(ctx.db, {
      id: "member-2",
      name: "Member Two",
      email: "member2@example.com",
      emailVerified: true,
      role: "admin",
    });

    await NavigationService.seedAdminNavigationOnFirstLogin(
      { db: ctx.db, env: ctx.env },
      "member-2",
    );
    const before = await adminDataFor(
      memberSession("member-2", "member2@example.com", "admin"),
    );

    await NavigationService.seedAdminNavigationOnFirstLogin(
      { db: ctx.db, env: ctx.env },
      "member-2",
    );
    const after = await adminDataFor(
      memberSession("member-2", "member2@example.com", "admin"),
    );
    expect(after.engines.length).toBe(before.engines.length);
  });

  it("skips non-admin and super admin accounts", async () => {
    await seedUser(ctx.db, {
      id: "plain-user",
      name: "Plain User",
      email: "plain@example.com",
      emailVerified: true,
      role: null,
    });

    await NavigationService.seedAdminNavigationOnFirstLogin(
      { db: ctx.db, env: ctx.env },
      "plain-user",
    );
    const data = await adminDataFor(
      memberSession("plain-user", "plain@example.com", null),
    );
    expect(data.engines).toHaveLength(0);
  });
});

describe("Navigation Favicon Route", () => {
  it("returns 400 when domain is missing", async () => {
    const res = await testRequest(app, "/api/navigation/favicon");
    expect(res.status).toBe(400);
  });

  it("returns 400 for an invalid domain", async () => {
    const res = await testRequest(
      app,
      "/api/navigation/favicon?domain=bad%20domain",
    );
    expect(res.status).toBe(400);
  });
});
