import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AGENT_SCOPES,
  expiryDays,
  KeyExpirySchema,
  KeyInputSchema,
  ManualRevisionSchema,
  PostActionSchema,
  PostCreateSchema,
  PostUpdateSchema,
  PostUploadSchema,
  PreviewSummarySchema,
  TaxonomyAssignmentSchema,
  TokenInputSchema,
} from "./contracts";
import { mediaDto, postDto } from "./dto";
import { agentSpec, OPERATIONS } from "./spec";
import { constantTimeEqual, readScopes } from "./store";

describe("Post-only automation contracts", () => {
  it("requires an explicit Save Token for every existing Post mutation", () => {
    for (const [schema, body] of [
      [PostUpdateSchema, { data: { title: "next" } }],
      [TokenInputSchema, {}],
      [PostActionSchema, { action: "publish" }],
      [TaxonomyAssignmentSchema, { tagIds: [] }],
      [ManualRevisionSchema, {}],
      [PostUploadSchema, {}],
    ] as const)
      expect(schema.safeParse(body).success).toBe(false);
    expect(
      PostUpdateSchema.safeParse({ saveToken: "known", data: {} }).success,
    ).toBe(false);
  });
  it("rejects boolean and array identifiers instead of coercing them into a Post target", () => {
    for (const id of [true, false, [1], [], { valueOf: () => 1 }]) {
      expect(
        PostUpdateSchema.safeParse({
          saveToken: "known",
          data: { categoryId: id },
        }).success,
      ).toBe(false);
    }
    expect(
      PostUpdateSchema.parse({ saveToken: "known", data: { categoryId: "12" } })
        .data.categoryId,
    ).toBe(12);
  });
  it("accepts full editor fields while excluding internal state and implicit publication", () => {
    expect(
      PostUpdateSchema.parse({
        saveToken: "known",
        data: {
          title: "Next",
          summary: null,
          slug: "next",
          contentJson: { type: "doc", content: [] },
          readTimeInMinutes: 3,
          publishedAt: null,
          visibility: "password",
          password: "replacement",
          passwordChannel: "contact",
          passwordHint: "hint",
          tagIds: [1],
          categoryId: 2,
          skillId: 3,
          authorId: "user",
        },
      }).data,
    ).toHaveProperty("authorId", "user");
    for (const field of [
      "passwordHash",
      "passwordCipher",
      "saveToken",
      "publicSnapshotJson",
      "publicationGeneration",
      "status",
      "author",
      "isSynced",
    ])
      expect(
        PostUpdateSchema.safeParse({
          saveToken: "known",
          data: { title: "next", [field]: "ATTACK" },
        }).success,
      ).toBe(false);
    expect(PostCreateSchema.safeParse({ status: "published" }).success).toBe(
      false,
    );
    expect(PostCreateSchema.safeParse({ status: "draft" }).success).toBe(true);
  });
  it("does not mix pin authorization with content changes or rich JSON with Markdown", () => {
    expect(
      PostUpdateSchema.safeParse({
        saveToken: "known",
        data: { pinnedAt: null },
      }).success,
    ).toBe(true);
    expect(
      PostUpdateSchema.safeParse({
        saveToken: "known",
        data: { pinnedAt: null, title: "next" },
      }).success,
    ).toBe(false);
    for (const schema of [PostCreateSchema, PreviewSummarySchema])
      expect(
        schema.safeParse({ contentMarkdown: "text", contentJson: null })
          .success,
      ).toBe(false);
    expect(
      PostUpdateSchema.safeParse({
        saveToken: "known",
        data: { contentJson: { text: "text", content: [] } },
      }).success,
    ).toBe(false);
    expect(
      PostUpdateSchema.safeParse({
        saveToken: "known",
        approvalId: crypto.randomUUID(),
        data: { title: "next" },
      }).success,
    ).toBe(true);
  });
  it("defaults to read scopes and rejects every unrelated scope", () => {
    expect(AGENT_SCOPES).toEqual([
      "posts:read",
      "posts:write",
      "taxonomy:read",
      "media:write",
    ]);
    const parsed = KeyInputSchema.parse({
      name: "assistant",
      requestId: crypto.randomUUID(),
    });
    expect(parsed.lifetimeDays).toBe(30);
    expect(expiryDays({unit: "months", value: 6})).toBe(180);
    expect(expiryDays({unit: "years", value: 1})).toBe(365);
    expect(expiryDays({unit: "permanent"})).toBeNull();
    expect(KeyInputSchema.parse({name:"legacy",requestId:crypto.randomUUID(),lifetimeDays:90}).lifetimeDays).toBe(90);
    expect(KeyInputSchema.safeParse({name:"legacy",requestId:crypto.randomUUID(),lifetimeDays:91}).success).toBe(false);
    expect(KeyInputSchema.safeParse({name:"permanent",requestId:crypto.randomUUID(),expiresIn:{unit:"permanent"}}).data?.lifetimeDays).toBeNull();
    expect(KeyInputSchema.safeParse({name:"custom",requestId:crypto.randomUUID(),expiresIn:{unit:"years",value:2}}).data?.lifetimeDays).toBe(730);
    expect(KeyExpirySchema.safeParse({unit:"years",value:101}).success).toBe(false);
    expect(parsed.scopes.every((scope) => scope.endsWith(":read"))).toBe(true);
    for (const lifetimeDays of [0, 91, 1.5])
      expect(
        KeyInputSchema.safeParse({ ...parsed, lifetimeDays }).success,
      ).toBe(false);
    for (const scope of [
      "users:write",
      "moments:read",
      "comments:write",
      "analytics:read",
      "taxonomy:write",
      "media:read",
    ])
      expect(
        KeyInputSchema.safeParse({ ...parsed, scopes: [scope] }).success,
      ).toBe(false);
    expect(readScopes('["posts:read","users:write",42,"posts:read"]')).toEqual([
      "posts:read",
    ]);
    expect(readScopes("broken")).toEqual([]);
    expect(constantTimeEqual("a", "a")).toBe(true);
    expect(constantTimeEqual("a", "aa")).toBe(false);
  });
  it("exports editor metadata and rich JSON without plaintext passwords or storage secrets", () => {
    const base = {
      id: 1,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      passwordHash: "HASH",
      passwordCipher: "CIPHER",
      password: "SECRET",
      authorId: "owner-id",
      user: { email: "PRIVATE_EMAIL" },
      publicSnapshotJson: { secret: true },
    };
    const post = postDto({
      ...base,
      title: "Draft",
      summary: null,
      slug: "draft",
      status: "draft",
      visibility: "password",
      readTimeInMinutes: 1,
      saveToken: "token",
      publishedAt: null,
      skillId: 2,
      passwordHint: "hint",
      passwordChannel: "contact",
      contentJson: { type: "doc", content: [] },
    });
    const mediaRecord = {
      ...base,
      key: "posts/1/a b.png",
      fileName: "a b.png",
      mimeType: "image/png",
      sizeInBytes: 2,
      width: null,
      height: null,
      url: "https://provider-secret.example/x",
    };
    const media = mediaDto(mediaRecord);
    for (const secret of [
      "HASH",
      "CIPHER",
      "SECRET",
      "PRIVATE_EMAIL",
      "provider-secret",
      "publicSnapshotJson",
    ])
      expect(JSON.stringify({ post, media })).not.toContain(secret);
    expect(post).toMatchObject({
      authorId: "owner-id",
      skillId: 2,
      hasPassword: true,
      saveToken: "token",
      passwordHint: "hint",
    });
    expect(post).not.toHaveProperty("password");
    expect(post).toHaveProperty("contentJson");
    expect(media.url).toBe("/images/posts/1/a%20b.png");
  });
});

describe("Post OpenAPI discovery", () => {
  const spec = agentSpec();
  type View = { [property: string]: View };
  const view = JSON.parse(JSON.stringify(spec)) as {
    paths: Record<string, Record<string, View>>;
    components: { schemas: Record<string, View> };
  };
  it("declares only Post bearer operations and browser control routes", () => {
    expect(spec.openapi).toBe("3.1.0");
    for (const [method, path, operationId] of OPERATIONS)
      expect(view.paths[path]?.[method.toLowerCase()]?.operationId).toBe(
        operationId,
      );
    for (const path of [
      "/moments",
      "/comments",
      "/analytics",
      "/media",
      "/media/delete",
      "/taxonomy/tags",
    ])
      expect(view.paths).not.toHaveProperty(path);
    expect(view.paths["/connections/approvals"].post["x-browser-only"]).toBe(
      true,
    );
    expect(view.paths["/connections/policy"].put.security).toEqual([
      { browserSession: [] },
    ]);
    expect(view.paths["/pairing/exchange"].post.security).toEqual([]);
    expect(view.paths["/posts"].post.security).toEqual([{ agentKey: [] }]);
    expect(
      OPERATIONS.every(([, path]) => !path.startsWith("/connections/")),
    ).toBe(true);
  });
  it("declares exact numeric Post/revision paths, action authorization and guarded writes", () => {
    const read = view.paths["/posts/{id}/revisions/{revisionId}"].get;
    expect(read.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "id",
          in: "path",
          required: true,
          schema: expect.objectContaining({ type: "integer" }),
        }),
        expect.objectContaining({
          name: "revisionId",
          in: "path",
          required: true,
        }),
      ]),
    );
    expect(view.paths["/connections/posts/{id}"].get.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "id",
          schema: expect.objectContaining({ type: "integer" }),
        }),
      ]),
    );
    expect(view.paths["/posts/{id}/taxonomy"].put["x-required-scopes"]).toEqual(
      ["posts:write"],
    );
    expect(view.paths["/posts/{id}/media"].post["x-required-scopes"]).toEqual([
      "media:write",
      "posts:write",
    ]);
    expect(
      view.paths["/posts/{id}/revisions/{revisionId}"].delete["x-post-action"],
    ).toBe("revision-delete");
    expect(read.responses["429"].headers).toHaveProperty("Retry-After");
    expect(
      view.paths["/posts/{id}"].patch.requestBody.content["application/json"]
        .schema.required,
    ).toContain("saveToken");
  });
  it("requires a Post-bound multipart image without caller-chosen storage folder", () => {
    const content = view.paths["/posts/{id}/media"].post.requestBody.content;
    expect(content["multipart/form-data"].schema).toMatchObject({
      required: ["image", "saveToken"],
      additionalProperties: false,
      properties: {
        image: { type: "string", format: "binary" },
        approvalId: { type: "string", format: "uuid" },
      },
    });
    expect(content["multipart/form-data"].schema.properties).not.toHaveProperty(
      "folder",
    );
    expect(content).not.toHaveProperty("application/json");
  });
  it("serializes recursive rich content and strict DTOs without schema failures", () => {
    expect(() => JSON.stringify(agentSpec())).not.toThrow();
    expect(z.toJSONSchema(KeyInputSchema, { io: "input" })).toHaveProperty(
      "properties",
    );
    expect(view.components.schemas.Post.additionalProperties).toBe(false);
    expect(view.components.schemas.Post.properties).not.toHaveProperty(
      "password",
    );
    expect(view.components.schemas.Post.properties).toHaveProperty(
      "contentJson",
    );
  });
});
