import type { JSONContent } from "@tiptap/react";
import { jsonContentToMarkdown } from "@/features/import-export/utils/markdown-serializer";

type DateValue = Date | string | number | null;
export const dateDto = (value: DateValue | undefined) =>
  value == null ? null : new Date(value).toISOString();
export function postDto(post: {
  id: number;
  title: string;
  summary: string | null;
  slug: string;
  status: "draft" | "published";
  visibility: string;
  readTimeInMinutes: number;
  createdAt: DateValue;
  updatedAt: DateValue;
  publishedAt: DateValue;
  pinnedAt?: DateValue;
  saveToken: string;
  tags?: { id: number; name: string }[];
  categoryId?: number | null;
  skillId?: number | null;
  authorId?: string | null;
  author?: string | null;
  password?: string | null;
  passwordChannel?: string | null;
  passwordHint?: string | null;
  contentJson?: JSONContent | null;
  isSynced?: boolean;
  hasPublicCache?: boolean;
}) {
  return {
    id: post.id,
    title: post.title,
    summary: post.summary,
    slug: post.slug,
    status: post.status,
    visibility: post.visibility,
    readTimeInMinutes: post.readTimeInMinutes,
    createdAt: dateDto(post.createdAt),
    updatedAt: dateDto(post.updatedAt),
    publishedAt: dateDto(post.publishedAt),
    pinnedAt: dateDto(post.pinnedAt),
    saveToken: post.saveToken,
    tags: post.tags?.map((tag) => ({ id: tag.id, name: tag.name })) ?? [],
    categoryId: post.categoryId ?? null,
    skillId: post.skillId ?? null,
    authorId: post.authorId ?? null,
    author: post.author ?? null,
    passwordChannel: post.passwordChannel ?? null,
    passwordHint: post.passwordHint ?? null,
    // Post access passwords can be changed, but are never exported in automation DTOs.
    ...(post.password !== undefined ? { hasPassword: !!post.password } : {}),
    ...(post.contentJson !== undefined
      ? {
          contentJson: post.contentJson,
          contentMarkdown: post.contentJson
            ? jsonContentToMarkdown(post.contentJson)
            : "",
        }
      : {}),
    ...(post.isSynced !== undefined ? { isSynced: post.isSynced } : {}),
    ...(post.hasPublicCache !== undefined
      ? { hasPublicCache: post.hasPublicCache }
      : {}),
  };
}
export function mediaDto(media: {
  id: number;
  key: string;
  fileName: string;
  mimeType: string;
  sizeInBytes: number;
  width: number | null;
  height: number | null;
  createdAt: DateValue;
}) {
  // Provider origins are never credentials or portable public access grants.
  return {
    id: media.id,
    key: media.key,
    url: `/images/${media.key.split("/").map(encodeURIComponent).join("/")}`,
    fileName: media.fileName,
    mimeType: media.mimeType,
    sizeInBytes: media.sizeInBytes,
    width: media.width,
    height: media.height,
    createdAt: dateDto(media.createdAt),
  };
}
