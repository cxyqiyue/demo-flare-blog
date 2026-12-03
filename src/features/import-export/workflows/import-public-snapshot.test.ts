import type { JSONContent } from "@tiptap/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stringifyFrontmatter } from "@/features/import-export/utils/frontmatter";
import * as PostRepo from "@/features/posts/data/posts.data";
import { POST_RENDER_VERSION } from "@/features/posts/render-version";
import * as PostService from "@/features/posts/services/posts.service";
import { createNodeD1 } from "../../../../tests/node-d1";
import { importSinglePost } from "./import-helpers";

const renderers = vi.hoisted(() => ({ highlight: vi.fn() }));
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("@/features/ai/ai.service", () => ({}));
vi.mock("@/features/search/service/search.service", () => ({}));
vi.mock("@/features/cache/edge-cache.service", () => ({
  getVersionedJson: async (
    _context: unknown,
    _namespace: string,
    _key: unknown,
    _schema: unknown,
    fetchValue: () => Promise<unknown>,
  ) => fetchValue(),
}));
vi.mock("@/features/posts/utils/content", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/posts/utils/content")>()),
  highlightCodeBlocks: renderers.highlight,
}));

let storage: ReturnType<typeof createNodeD1>;
let env: Env;
let background: Promise<unknown>[];
const body = (text: string): JSONContent => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
beforeEach(() => {
  storage = createNodeD1();
  background = [];
  env = {
    DB: storage.binding,
    R2: { put: vi.fn(async () => undefined) },
  } as unknown as Env;
  renderers.highlight.mockReset().mockImplementation(async (content) => ({
    ...content,
    attrs: { highlighted: true },
  }));
});
afterEach(async () => {
  await Promise.all(background);
  storage.close();
});
function publicRead(slug: string) {
  return PostService.findPostBySlug(
    {
      db: storage.db,
      env,
      executionCtx: {
        waitUntil: (task: Promise<unknown>) => background.push(task),
      } as unknown as ExecutionContext,
    },
    { slug },
  );
}
async function importPost(
  mode: "native" | "markdown",
  options: {
    status?: "draft" | "published";
    publishedAt?: string;
    visibility?: "public" | "private" | "password";
    image?: boolean;
  } = {},
) {
  const slug = `imported-${mode}`;
  const entry = {
    dir: slug,
    title: "Imported post",
    prefix: `posts/${slug}`,
    mdPath: `posts/${slug}/index.md`,
  };
  const content = body("IMPORTED_PUBLIC_BODY");
  if (options.image) {
    content.content?.push({
      type: "image",
      attrs: { src: "/images/original.png" },
    });
  }
  const files: Record<string, Uint8Array> = {
    [entry.mdPath]: new TextEncoder().encode(
      stringifyFrontmatter(
        {
          title: entry.title,
          slug,
          status: options.status ?? "published",
          publishedAt: options.publishedAt ?? "2024-01-01T00:00:00.000Z",
          visibility: options.visibility ?? "public",
          tags: [],
          readTimeInMinutes: 1,
        },
        `IMPORTED_PUBLIC_BODY${options.image ? "\n\n![picture](images/original.png)" : ""}`,
      ),
    ),
  };
  if (mode === "native") {
    files[`${entry.prefix}/content.json`] = new TextEncoder().encode(
      JSON.stringify(content),
    );
  }
  if (options.image) {
    files[`${entry.prefix}/images/original.png`] = new Uint8Array([1, 2, 3]);
  }
  await importSinglePost(env, files, entry, mode);
  return (await PostRepo.findPostBySlug(storage.db, slug))!;
}

describe.each(["native", "markdown"] as const)("%s import snapshot", (mode) => {
  it("publishes the rewritten, highlighted import and isolates later edits", async () => {
    const imported = await importPost(mode, { image: true });
    expect(imported.publicContentJson).toEqual(imported.contentJson);
    expect(imported.publicContentRenderVersion).toBe(POST_RENDER_VERSION);
    expect(JSON.stringify(imported.publicContentJson)).toContain(
      "IMPORTED_PUBLIC_BODY",
    );
    const renderedInput = renderers.highlight.mock.calls[0][0];
    expect(JSON.stringify(renderedInput)).not.toContain("images/original.png");
    expect(env.R2.put).toHaveBeenCalledOnce();
    await PostRepo.updatePost(storage.db, imported.id, {
      contentJson: body("LATER_UNPUBLISHED_EDIT"),
    });
    const result = await publicRead(imported.slug);
    // Public media access normalizes image query parameters; the imported body
    // and uploaded object identity must still survive independently of edits.
    expect(JSON.stringify(result?.contentJson)).toContain(
      "IMPORTED_PUBLIC_BODY",
    );
    expect(result?.contentJson?.attrs).toEqual({ highlighted: true });
    expect(JSON.stringify(result?.contentJson)).toContain(
      vi.mocked(env.R2.put).mock.calls[0][0],
    );
    expect(JSON.stringify(result)).not.toContain("LATER_UNPUBLISHED_EDIT");
  });

  it("keeps imported drafts without a public snapshot or public response", async () => {
    const imported = await importPost(mode, { status: "draft" });
    expect(imported.contentJson).not.toBeNull();
    expect(imported.publicContentJson).toBeNull();
    expect(imported.publicContentRenderVersion).toBeNull();
    expect(await publicRead(imported.slug)).toBeNull();
  });

  it("does not expose a prepared snapshot before its future publication date", async () => {
    const imported = await importPost(mode, {
      publishedAt: "2999-01-01T00:00:00.000Z",
    });
    expect(imported.publicContentJson).toEqual(imported.contentJson);
    expect(await publicRead(imported.slug)).toBeNull();
  });

  it.each([
    "private",
    "password",
  ] as const)("keeps the %s import behind its existing public gate", async (visibility) => {
    const imported = await importPost(mode, { visibility });
    expect(imported.publicContentJson).toEqual(imported.contentJson);
    const result = await publicRead(imported.slug);
    expect(result?.gate).not.toBeNull();
    expect(JSON.stringify(result)).not.toContain("IMPORTED_PUBLIC_BODY");
  });

  it("keeps highlight failures retryable without dropping the public body", async () => {
    renderers.highlight.mockRejectedValueOnce(
      new Error("highlight unavailable"),
    );
    const imported = await importPost(mode);
    expect(imported.publicContentJson).toEqual(imported.contentJson);
    expect(imported.publicContentJson).not.toBeNull();
    expect(imported.publicContentRenderVersion).toBeNull();
    expect((await publicRead(imported.slug))?.contentJson).not.toBeNull();
    expect(renderers.highlight).toHaveBeenCalledTimes(2);
  });
});
