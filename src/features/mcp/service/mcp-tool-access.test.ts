import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OAuthScope } from "@/features/oauth-provider/oauth-provider.shared";
import { commentsDeleteTool } from "../features/comments/tools/comments-delete.tool";
import { commentsSetStatusTool } from "../features/comments/tools/comments-set-status.tool";
import { friendLinksCreateTool } from "../features/friend-links/tools/friend-links-create.tool";
import { friendLinksDeleteTool } from "../features/friend-links/tools/friend-links-delete.tool";
import { friendLinksUpdateTool } from "../features/friend-links/tools/friend-links-update.tool";
import { mediaDeleteTool } from "../features/media/tools/media-delete.tool";
import { postsCreateDraftTool } from "../features/posts/tools/posts-create-draft.tool";
import { postsDeleteTool } from "../features/posts/tools/posts-delete.tool";
import { postsSetVisibilityTool } from "../features/posts/tools/posts-set-visibility.tool";
import { postsUpdateTool } from "../features/posts/tools/posts-update.tool";
import { postsSetTagsTool } from "../features/tags/tools/posts-set-tags.tool";
import { tagsCreateTool } from "../features/tags/tools/tags-create.tool";
import { tagsDeleteTool } from "../features/tags/tools/tags-delete.tool";
import { tagsUpdateTool } from "../features/tags/tools/tags-update.tool";
import type { McpToolContext } from "./mcp.types";
import {
  defineMcpTool,
  type McpToolDefinition,
  type McpToolResult,
  registerMcpTool,
} from "./mcp-tool";

const calls = vi.hoisted(() => ({
  findComment: vi.fn(),
  deleteComment: vi.fn(),
  moderateComment: vi.fn(),
  createFriend: vi.fn(),
  updateFriend: vi.fn(),
  approveFriend: vi.fn(),
  rejectFriend: vi.fn(),
  deleteFriend: vi.fn(),
  deleteMedia: vi.fn(),
  getTags: vi.fn(),
  createTag: vi.fn(),
  updateTag: vi.fn(),
  deleteTag: vi.fn(),
  setTags: vi.fn(),
  getPostTags: vi.fn(),
  createPost: vi.fn(),
  updatePost: vi.fn(),
  findPost: vi.fn(),
  deletePost: vi.fn(),
  processPost: vi.fn(),
}));
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/lib/env/server.env", () => ({ serverEnv: (env: Env) => env }));
vi.mock("@/lib/utils", () => ({ toLocalDateString: () => "2026-12-01" }));
vi.mock("@/features/comments/comments.service", () => ({
  findCommentById: calls.findComment,
  adminDeleteComment: calls.deleteComment,
  moderateComment: calls.moderateComment,
}));
vi.mock("@/features/friend-links/friend-links.service", () => ({
  createFriendLink: calls.createFriend,
  updateFriendLink: calls.updateFriend,
  approveFriendLink: calls.approveFriend,
  rejectFriendLink: calls.rejectFriend,
  deleteFriendLink: calls.deleteFriend,
}));
vi.mock("@/features/media/service/media.service", () => ({
  deleteImage: calls.deleteMedia,
}));
vi.mock("@/features/tags/tags.service", () => ({
  getTags: calls.getTags,
  createTag: calls.createTag,
  updateTag: calls.updateTag,
  deleteTag: calls.deleteTag,
  setPostTags: calls.setTags,
  getTagsByPostId: calls.getPostTags,
}));
vi.mock("@/features/posts/services/posts.service", () => ({
  createEmptyPost: calls.createPost,
  updatePost: calls.updatePost,
  findPostById: calls.findPost,
  deletePost: calls.deletePost,
  startPostProcessWorkflow: calls.processPost,
}));
vi.mock("@/features/mcp/features/posts/service/mcp-posts.service", () => ({
  toPostUpdateInput: async (input: { id: number; title?: string }) => ({
    id: input.id,
    data: { title: input.title },
  }),
  serializeMcpPostDetail: (post: { id: number }) => ({ id: post.id }),
}));

function context(
  role: "anonymous" | "user" | "admin" | "super",
  scopes: OAuthScope[],
): McpToolContext {
  const user = {
    id: "owner-a",
    email: role === "super" ? "root@example.com" : "owner@example.com",
    role: role === "user" ? "user" : "admin",
  };
  return {
    db: {},
    env: { ADMIN_EMAIL: "root@example.com" },
    executionCtx: { waitUntil: vi.fn() },
    session: role === "anonymous" ? null : { user },
    principal: { clientId: "client", subject: user.id, scopes },
  } as unknown as McpToolContext;
}
type Handler = (args: Record<string, unknown>) => Promise<McpToolResult>;
function registered(tool: McpToolDefinition, current: McpToolContext): Handler {
  const handlers: Handler[] = [];
  const server = {
    registerTool: (_name: string, _options: unknown, handler: Handler) =>
      handlers.push(handler),
  };
  registerMcpTool(server as unknown as McpServer, current, tool);
  if (!handlers[0]) throw new Error("Tool was not registered");
  return handlers[0];
}
const globalTools: { tool: McpToolDefinition; scope: OAuthScope }[] = [
  { tool: commentsDeleteTool, scope: "comments:write" },
  { tool: commentsSetStatusTool, scope: "comments:write" },
  { tool: friendLinksCreateTool, scope: "friend-links:write" },
  { tool: friendLinksUpdateTool, scope: "friend-links:write" },
  { tool: friendLinksDeleteTool, scope: "friend-links:write" },
  { tool: mediaDeleteTool, scope: "media:write" },
  { tool: tagsCreateTool, scope: "posts:write" },
  { tool: tagsUpdateTool, scope: "posts:write" },
  { tool: tagsDeleteTool, scope: "posts:write" },
  { tool: postsSetTagsTool, scope: "posts:write" },
];
const blockedCases = globalTools.flatMap(({ tool, scope }) =>
  (["anonymous", "user", "admin"] as const).map((role) => ({
    tool,
    scope,
    role,
  })),
);
beforeEach(() => {
  vi.clearAllMocks();
  const post = {
    id: 7,
    title: "Own Post",
    slug: "own-post",
    status: "draft",
    publishedAt: null,
  };
  calls.createPost.mockResolvedValue({ id: 7 });
  calls.findPost.mockResolvedValue(post);
  calls.updatePost.mockResolvedValue({ data: post, error: null });
  calls.deletePost.mockResolvedValue({ data: { success: true }, error: null });
  calls.processPost.mockResolvedValue({ data: { id: 7 }, error: null });
  calls.deleteMedia.mockResolvedValue({ data: { success: true }, error: null });
});

describe("MCP Web-equivalent global write permissions", () => {
  it.each(
    blockedCases,
  )("blocks $role from $tool.name before any resource service runs", async ({
    role,
    tool,
    scope,
  }) => {
    const result = await registered(
      tool,
      context(role, [scope]),
    )({ id: 7, postId: 7, key: "file.png", tagNames: ["new-global-tag"] });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain("Super-admin access");
    for (const mock of Object.values(calls))
      expect(mock).not.toHaveBeenCalled();
  });

  it.each(
    globalTools,
  )("requires scope as well as super-admin for $tool.name", async ({
    tool,
  }) => {
    const handler = vi.fn(async () => ({
      content: [{ type: "text" as const, text: "executed" }],
    }));
    const result = await registered(
      { ...tool, handler } as McpToolDefinition,
      context("super", []),
    )({});
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain("Missing required scopes");
    expect(handler).not.toHaveBeenCalled();
  });

  it.each(
    globalTools,
  )("permits current super-admin with scope for $tool.name", async ({
    tool,
    scope,
  }) => {
    const handler = vi.fn(async () => ({
      content: [{ type: "text" as const, text: "executed" }],
    }));
    const result = await registered(
      { ...tool, handler } as McpToolDefinition,
      context("super", [scope]),
    )({});
    expect(result.isError).not.toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });

  it("uses the current user instead of an unchanged token grant after downgrade", async () => {
    const current = context("super", ["media:write"]);
    current.session.user.email = "ordinary@example.com";
    const result = await registered(
      mediaDeleteTool,
      current,
    )({ key: "file.png" });
    expect(result.isError).toBe(true);
    expect(calls.deleteMedia).not.toHaveBeenCalled();
  });

  it("allows a configured super-admin even when its database role is user", async () => {
    const current = context("super", ["media:write"]);
    current.session.user.role = "user";
    expect(
      (await registered(mediaDeleteTool, current)({ key: "file.png" })).isError,
    ).not.toBe(true);
    expect(calls.deleteMedia).toHaveBeenCalledOnce();
  });

  it("also enforces role requirements for tools without input", async () => {
    const handler = vi.fn(async () => ({
      content: [{ type: "text" as const, text: "executed" }],
    }));
    const tool = defineMcpTool({
      name: "no-input-global-write",
      description: "Test",
      requiredScopes: { media: ["write"] },
      requiredRole: "super-admin",
      handler,
    });
    expect(
      (await registered(tool, context("admin", ["media:write"]))({})).isError,
    ).toBe(true);
    expect(handler).not.toHaveBeenCalled();
    expect(
      (await registered(tool, context("super", ["media:write"]))({})).isError,
    ).not.toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });
});

describe("ordinary-admin own-Post capabilities remain delegated to owner-checked services", () => {
  const ownPostTools: {
    tool: McpToolDefinition;
    args: Record<string, unknown>;
    service: typeof calls.createPost;
  }[] = [
    { tool: postsCreateDraftTool, args: {}, service: calls.createPost },
    {
      tool: postsUpdateTool,
      args: { id: 7, title: "Updated" },
      service: calls.updatePost,
    },
    { tool: postsDeleteTool, args: { id: 7 }, service: calls.deletePost },
    {
      tool: postsSetVisibilityTool,
      args: { id: 7, visibility: "draft" },
      service: calls.processPost,
    },
  ];
  it.each(ownPostTools)("keeps $tool.name available with posts:write", async ({
    tool,
    args,
    service,
  }) => {
    const result = await registered(
      tool,
      context("admin", ["posts:write"]),
    )(args);
    expect(result.isError).not.toBe(true);
    expect(service).toHaveBeenCalledOnce();
  });
});
