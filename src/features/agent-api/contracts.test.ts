import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  CommentCreateSchema,
  KeyInputSchema,
  MomentFieldsSchema,
  MomentUpdateSchema,
  PostActionSchema,
  PostUpdateSchema,
  TaxonomyAssignmentSchema,
  TokenInputSchema,
} from "./contracts";
import { commentDto, mediaDto, momentDto, postDto } from "./dto";
import { isSafeMomentImage } from "./images";
import { agentSpec, OPERATIONS } from "./spec";
import { constantTimeEqual, readScopes } from "./store";

// Contract tests intentionally inspect public schema shape and data projection, not source strings.
describe("Agent v1 strict contracts", () => {
  it("requires saveToken on every existing-content mutation and rejects server-only fields", () => {
    for (const [schema, body] of [
      [PostUpdateSchema, { data: { title: "next" } }],
      [TokenInputSchema, {}],
      [PostActionSchema, { action: "publish" }],
      [TaxonomyAssignmentSchema, { tagIds: [] }],
      [MomentUpdateSchema, { contentMarkdown: "next", images: [] }],
    ] as const)
      expect(schema.safeParse(body).success).toBe(false);
    for (const field of [
      "passwordHash",
      "passwordCipher",
      "authorId",
      "saveToken",
      "publicSnapshotJson",
      "contentJson",
      "publicationGeneration",
    ])
      expect(
        PostUpdateSchema.safeParse({
          saveToken: "known",
          data: { title: "next", [field]: "ATTACK" },
        }).success,
      ).toBe(false);
    expect(
      PostUpdateSchema.safeParse({ saveToken: "known", data: {} }).success,
    ).toBe(false);
    expect(
      CommentCreateSchema.safeParse({
        content: "comment",
        postId: 1,
        momentId: 2,
      }).success,
    ).toBe(false);
  });
  it("defaults read scopes and thirty days, rejects overlong lifetimes and unknown scopes", () => {
    const parsed = KeyInputSchema.parse({
      name: "assistant",
      requestId: crypto.randomUUID(),
    });
    expect(parsed.lifetimeDays).toBe(30);
    expect(parsed.scopes.every((scope) => scope.endsWith(":read"))).toBe(true);
    for (const lifetimeDays of [0, 91, 1.5])
      expect(
        KeyInputSchema.safeParse({ ...parsed, lifetimeDays }).success,
      ).toBe(false);
    expect(
      KeyInputSchema.safeParse({ ...parsed, scopes: ["users:write"] }).success,
    ).toBe(false);
    expect(
      KeyInputSchema.safeParse({
        ...parsed,
        scopes: ["posts:read", "posts:read"],
      }).data?.scopes,
    ).toEqual(["posts:read"]);
    expect(readScopes('["posts:read","users:write",42,"posts:read"]')).toEqual([
      "posts:read",
    ]);
    expect(readScopes("broken")).toEqual([]);
    expect(constantTimeEqual("a", "a")).toBe(true);
    expect(constantTimeEqual("a", "aa")).toBe(false);
  });
  it.each([
    "https://example.com/photo.webp",
    "http://example.com/photo.jpg?width=400",
    "/images/moments/photo.png",
    "/images/图片%20测试.png",
    "/images/folder/photo%40x.png",
  ])("accepts safe image location %s", (image) => {
    expect(isSafeMomentImage(image)).toBe(true);
    expect(
      MomentFieldsSchema.safeParse({
        contentMarkdown: "image",
        images: [image],
      }).success,
    ).toBe(true);
  });
  it.each([
    "javascript:alert(1)",
    "data:image/png;base64,xxx",
    "file:///tmp/x.png",
    "//host/x.png",
    "/media/x.png",
    "/images/../x.png",
    "/images/%2e%2e/x.png",
    "/images/x%2fy.png",
    "/images/x%252fy.png",
    "/images/x\\y.png",
    "/images/x.png?original=true",
    "/images/exports/private.zip",
    "/images/%65xports/private.zip",
    "https://user:password@example.com/x.png",
    " https://example.com/x.png",
    "/images/%00.png",
  ])("rejects unsafe image location %s", (image) => {
    expect(isSafeMomentImage(image)).toBe(false);
    expect(
      MomentFieldsSchema.safeParse({
        contentMarkdown: "image",
        images: [image],
      }).success,
    ).toBe(false);
  });
  it("projects whitelisted Post, Moment, Comment and media data without secrets or provider origins", () => {
    const base = {
      id: 1,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      passwordHash: "HASH",
      passwordCipher: "CIPHER",
      password: "SECRET",
      authorId: "PRIVATE_OWNER",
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
      contentJson: null,
    });
    const moment = momentDto({
      ...base,
      content: null,
      images: [],
      videoUrl: null,
      saveToken: "moment-token",
    });
    const comment = commentDto({
      ...base,
      content: { type: "doc", content: [] },
      postId: 1,
      momentId: null,
      status: "pending",
      rootId: null,
      replyToCommentId: null,
    });
    const mediaRecord = {
      ...base,
      key: "moments/a b.png",
      fileName: "a b.png",
      mimeType: "image/png",
      sizeInBytes: 2,
      width: null,
      height: null,
      url: "https://provider-secret.example/x",
    };
    const media = mediaDto(mediaRecord);
    const serialized = JSON.stringify({ post, moment, comment, media });
    for (const secret of [
      "HASH",
      "CIPHER",
      "SECRET",
      "PRIVATE_OWNER",
      "PRIVATE_EMAIL",
      "provider-secret",
      "publicSnapshotJson",
    ])
      expect(serialized).not.toContain(secret);
    expect(media.url).toBe("/images/moments/a%20b.png");
    expect(post).toHaveProperty("saveToken", "token");
    expect(moment).toHaveProperty("saveToken", "moment-token");
  });
});

describe("OpenAPI discovery agrees with HTTP contracts", () => {
  const spec = agentSpec();
  type SchemaView = { [property: string]: SchemaView };
  const view = JSON.parse(JSON.stringify(spec)) as {
    paths: Record<string, Record<string, SchemaView>>;
    components: { schemas: Record<string, SchemaView> };
  };
  it("includes every content route plus credential receipts and anonymous pairing", () => {
    expect(spec.openapi).toBe("3.1.0");
    for (const [method, path, operationId] of OPERATIONS)
      expect(view.paths[path]?.[method.toLowerCase()]?.operationId).toBe(
        operationId,
      );
    expect(
      view.paths["/connections/receipts/{requestId}/cancel"].post[
        "x-browser-only"
      ],
    ).toBe(true);
    expect(view.paths["/pairing/exchange"].post.security).toEqual([]);
    expect(view.paths["/connections/keys"].post.security).toEqual([
      { browserSession: [] },
    ]);
  });
  it("declares required numeric path parameters and schema-backed success/error responses", () => {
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
    expect(view.paths["/posts"].post.responses).toHaveProperty("201");
    expect(
      read.responses["200"].content["application/json"].schema.properties.data
        .$ref,
    ).toBe("#/components/schemas/readRevision");
    expect(read.responses["409"].content["application/json"].schema.$ref).toBe(
      "#/components/schemas/Error",
    );
    expect(read.responses["429"].headers).toHaveProperty("Retry-After");
    expect(view.paths["/posts/{id}/taxonomy"].put["x-required-scopes"]).toEqual(
      ["taxonomy:write", "posts:write"],
    );
  });
  it("documents multipart binary images rather than an absent or JSON body", () => {
    const content = view.paths["/media"].post.requestBody.content;
    expect(content["multipart/form-data"].schema).toMatchObject({
      required: ["image"],
      additionalProperties: false,
      properties: {
        image: { type: "string", format: "binary" },
        folder: { maxLength: 500 },
      },
    });
    expect(content).not.toHaveProperty("application/json");
    expect(
      view.paths["/posts/{id}"].patch.requestBody.content["application/json"]
        .schema.required,
    ).toContain("saveToken");
  });
  it("serializes Zod inputs without transforms or schema-generation failures", () => {
    expect(() => JSON.stringify(agentSpec())).not.toThrow();
    expect(z.toJSONSchema(KeyInputSchema, { io: "input" })).toHaveProperty(
      "properties",
    );
    expect(view.components.schemas.Post.additionalProperties).toBe(false);
    expect(view.components.schemas.Comment.properties).not.toHaveProperty(
      "email",
    );
  });
});
