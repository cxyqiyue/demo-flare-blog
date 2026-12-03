import type { JSONContent } from "@tiptap/react";
import { getContentTypeFromKey } from "@/features/media/utils/media.utils";
import {
  controlledMediaUrl,
  replaceMediaUrlReferences,
} from "@/features/media/utils/post-media-access";
import { POST_RENDER_VERSION } from "@/features/posts/render-version";
import { NullableJsonContentSchema } from "@/features/posts/schema/json-content.schema";
import { highlightCodeBlocks, slugify } from "@/features/posts/utils/content";
import type { Locale } from "@/lib/i18n";
import { m } from "@/paraglide/messages";
import type { PostEntry } from "../import-export.schema";
import type {
  ArchiveMedia,
  ArchivePost,
  NativeArchive,
} from "../native-archive.schema";
import {
  assertJsonBudget,
  ImportValidationError,
  validateNativeArchive,
} from "../native-archive.schema";
import { normalizeFrontmatter, parseFrontmatter } from "../utils/frontmatter";
import { markdownToJsonContent } from "../utils/markdown-parser";
import { mapArchiveStrings } from "../utils/native-export";
import { readNativeArchive, restoreNativePost } from "../utils/native-import";
import { listDirectories, readJsonFile, readTextFile } from "../utils/zip";

export function enumerateNativePosts(
  files: Record<string, Uint8Array>,
): PostEntry[] {
  const archive = readNativeArchive(files);
  if (archive)
    return archive.posts.map((post) => ({
      dir: String(post.id),
      title: post.title,
      prefix: "",
      nativeId: post.id,
    }));
  return listDirectories(files, "posts/").flatMap((dir) => {
    const raw = readTextFile(files, `posts/${dir}/index.md`);
    const data = raw ? normalizeFrontmatter(parseFrontmatter(raw).data) : null;
    return data
      ? [{ dir, title: data.title || dir, prefix: `posts/${dir}` }]
      : [];
  });
}

export function enumerateMarkdownPosts(
  files: Record<string, Uint8Array>,
): PostEntry[] {
  return Object.keys(files)
    .filter((path) => path.endsWith(".md") && !path.startsWith("__MACOSX/"))
    .flatMap((path) => {
      const raw = readTextFile(files, path);
      const data = raw
        ? normalizeFrontmatter(parseFrontmatter(raw).data)
        : null;
      const dir = path.replace(/\.md$/, "").split("/").pop() || path;
      return data
        ? [
            {
              dir,
              title: data.title || dir,
              prefix: path.includes("/")
                ? path.slice(0, path.lastIndexOf("/"))
                : "",
              mdPath: path,
            },
          ]
        : [];
    });
}

export function resolveRelativePath(base: string, relative: string): string {
  const parts = base.split("/").filter(Boolean);
  for (const part of relative.split("/")) {
    if (part === "..") {
      if (!parts.length) return "";
      parts.pop();
    } else if (part !== "." && part) parts.push(part);
  }
  return parts.join("/");
}

/** Old archives and standalone Markdown use the same transactional restore path. */
export async function importSinglePost(
  env: Env,
  files: Record<string, Uint8Array>,
  entry: PostEntry,
  mode: "native" | "markdown",
  locale: Locale = "zh",
  taskId: string = crypto.randomUUID(),
) {
  const entryId =
    entry.nativeId === undefined
      ? (entry.mdPath ?? entry.prefix)
      : String(entry.nativeId);
  if (mode === "native") {
    const archive = readNativeArchive(files);
    if (archive) {
      const post = archive.posts.find((item) => item.id === entry.nativeId);
      if (!post)
        throw new ImportValidationError("Missing native Post identity");
      return restoreNativePost(
        env,
        files,
        archive,
        post,
        taskId,
        entryId,
        locale,
      );
    }
  }
  const path =
    mode === "native"
      ? `${entry.prefix}/index.md`
      : (entry.mdPath ?? `${entry.prefix}/${entry.dir}.md`);
  const raw = readTextFile(files, path);
  if (raw === null) throw new ImportValidationError("Missing Post document");
  const { data, content } = parseFrontmatter(raw);
  const metadata = normalizeFrontmatter(data);
  if (!metadata)
    throw new ImportValidationError(
      m.import_export_import_error_invalid_metadata({}, { locale }),
    );
  const warnings: string[] = [];
  const createdAt =
    metadata.createdAt ?? metadata.publishedAt ?? new Date().toISOString();
  const media: ArchiveMedia[] = [];
  let body: JSONContent | null = null;
  let markdown = content;
  if (mode === "native") {
    const value = readJsonFile(files, `${entry.prefix}/content.json`);
    if (value !== null) {
      assertJsonBudget(value);
      const result = NullableJsonContentSchema.safeParse(value);
      if (!result.success)
        throw new ImportValidationError("Invalid native content JSON");
      body = result.data;
    }
    for (const mediaPath of Object.keys(files).filter((item) =>
      item.startsWith(`${entry.prefix}/images/`),
    )) {
      const key = mediaPath.slice(`${entry.prefix}/images/`.length);
      media.push({
        id: `m${media.length + 1}`,
        provider: "r2",
        key,
        path: mediaPath,
        fileName: key.split("/").pop()!,
        mimeType: getContentTypeFromKey(key) ?? "application/octet-stream",
        sizeInBytes: files[mediaPath].length,
        createdAt,
      });
    }
    // v1 has no stable Post IDs for comments and contains only aggregate visits.
    warnings.push(
      m.import_export_import_warning_legacy_relations({}, { locale }),
    );
  } else {
    const byPath = new Map<string, ArchiveMedia>();
    markdown = replaceMediaUrlReferences(markdown, (url) => {
      if (/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(url)) return url;
      let relative: string;
      try {
        relative = decodeURIComponent(url.split(/[?#]/)[0]);
      } catch {
        return url;
      }
      const mediaPath = resolveRelativePath(entry.prefix, relative);
      if (!mediaPath || !Object.hasOwn(files, mediaPath)) return url;
      let item = byPath.get(mediaPath);
      if (!item) {
        const id = `m${media.length + 1}`;
        const fileName = mediaPath.split("/").pop()!;
        item = {
          id,
          provider: "r2",
          key: `markdown/${id}/${fileName}`,
          path: mediaPath,
          fileName,
          mimeType:
            getContentTypeFromKey(fileName) ?? "application/octet-stream",
          sizeInBytes: files[mediaPath].length,
          createdAt,
        };
        byPath.set(mediaPath, item);
        media.push(item);
      }
      return controlledMediaUrl(item);
    });
  }
  if (!body && markdown.trim()) body = await markdownToJsonContent(markdown);
  // Old native documents sometimes stored relative image/link paths in JSON.
  if (mode === "native")
    body = mapArchiveStrings(body, (url) => {
      const item = media.find(
        (item) =>
          url.split(/[?#]/)[0] === `images/${item.key}` ||
          url.split(/[?#]/)[0] === `./images/${item.key}`,
      );
      return item ? controlledMediaUrl(item) : url;
    });
  let renderVersion: string | null = null;
  if (body) {
    try {
      body = await highlightCodeBlocks(body);
      renderVersion = POST_RENDER_VERSION;
    } catch {
      /* lazy renderer can retry */
    }
  }
  const title = metadata.title || entry.dir || "Untitled";
  const published = mode === "markdown" && metadata.status === "published";
  if (mode === "native" && metadata.status === "published")
    warnings.push(
      m.import_export_import_warning_legacy_snapshot({ title }, { locale }),
    );
  const post: ArchivePost = {
    id: 1,
    title,
    slug: slugify(metadata.slug || title),
    summary: metadata.summary ?? null,
    status: published ? "published" : "draft",
    visibility: metadata.visibility ?? "public",
    authorEmail: typeof data.authorEmail === "string" ? data.authorEmail : null,
    contentJson: body,
    publicContentJson: published ? body : null,
    publicContentRenderVersion: published ? renderVersion : null,
    passwordChannel: metadata.passwordChannel ?? null,
    passwordHint: null,
    readTimeInMinutes: metadata.readTimeInMinutes,
    publishedAt: metadata.publishedAt ?? (published ? createdAt : null),
    pinnedAt: null,
    createdAt,
    updatedAt: metadata.updatedAt ?? createdAt,
    tags: [...new Set(metadata.tags)].map((name) => ({ name, createdAt })),
    category: null,
    publicCategory: null,
  };
  const archive: NativeArchive = {
    version: "2.0",
    origins: [],
    posts: [post],
    comments: [],
    pageViews: [],
    media,
  };
  // Legacy media paths are validated by the ZIP parser, not the v2 media/ layout.
  validateNativeArchive(archive);
  return restoreNativePost(
    env,
    files,
    archive,
    post,
    taskId,
    entryId,
    locale,
    warnings,
  );
}
