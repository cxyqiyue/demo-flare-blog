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
  saveToken: string;
  tags?: { id: number; name: string }[];
  categoryId?: number | null;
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
    saveToken: post.saveToken,
    tags: post.tags?.map((tag) => ({ id: tag.id, name: tag.name })) ?? [],
    categoryId: post.categoryId ?? null,
    ...(post.contentJson !== undefined
      ? {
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
export function momentDto(moment: {
  id: number;
  content: JSONContent | null;
  images: string[];
  videoUrl: string | null;
  createdAt: DateValue;
  updatedAt: DateValue;
  saveToken: string;
}) {
  return {
    id: moment.id,
    contentMarkdown: moment.content
      ? jsonContentToMarkdown(moment.content)
      : "",
    images: moment.images,
    videoUrl: moment.videoUrl,
    createdAt: dateDto(moment.createdAt),
    updatedAt: dateDto(moment.updatedAt),
    saveToken: moment.saveToken,
  };
}
export function commentDto(comment: {
  id: number;
  postId: number | null;
  momentId: number | null;
  content: JSONContent | null;
  status: string;
  rootId: number | null;
  replyToCommentId: number | null;
  createdAt: DateValue;
  updatedAt: DateValue;
}) {
  return {
    id: comment.id,
    postId: comment.postId,
    momentId: comment.momentId,
    contentMarkdown: comment.content
      ? jsonContentToMarkdown(comment.content)
      : "",
    status: comment.status,
    rootId: comment.rootId,
    replyToCommentId: comment.replyToCommentId,
    createdAt: dateDto(comment.createdAt),
    updatedAt: dateDto(comment.updatedAt),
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
  // Access remains behind the existing live Post/media gate. Never emit a provider origin URL.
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
