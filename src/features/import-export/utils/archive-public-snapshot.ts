import type { PublicPostSnapshot } from "@/lib/db/schema/posts.table";
import type { ArchivePost } from "../native-archive.schema";

/** Metadata in older v2 archives reflects their old public behavior, not a proven publication. */
export function normalizeArchivePublication(source: ArchivePost): ArchivePost {
  const snapshot = source.publicSnapshotJson;
  if (snapshot) {
    return {
      ...source,
      publicSlug: snapshot.slug,
      publicContentJson: snapshot.contentJson,
      publicTags: snapshot.tags.map((tag) => ({
        name: tag.name,
        createdAt: new Date(tag.createdAt * 1000).toISOString(),
      })),
      publicCategory: snapshot.category
        ? {
            name: snapshot.category.name,
            createdAt: source.publicCategory?.createdAt ?? source.createdAt,
          }
        : null,
    };
  }
  if (source.publicContentJson === null) {
    return {
      ...source,
      publicSnapshotJson: null,
      publicSlug: null,
      publicTags: [],
    };
  }
  const publicTags = source.publicTags ?? source.tags;
  const publicSlug = source.publicSlug ?? source.slug;
  const publicSnapshotJson: PublicPostSnapshot = {
    version: 1,
    title: source.title,
    summary: source.summary,
    slug: publicSlug,
    readTimeInMinutes: source.readTimeInMinutes,
    publishedAt:
      source.publishedAt === null
        ? null
        : Math.floor(new Date(source.publishedAt).getTime() / 1000),
    updatedAt: Math.floor(new Date(source.updatedAt).getTime() / 1000),
    contentJson: source.publicContentJson,
    // Archive IDs are hints only. commitImportPost remaps these names atomically.
    category: source.publicCategory
      ? { id: 1, name: source.publicCategory.name }
      : null,
    tags: publicTags.map((tag, index) => ({
      id: index + 1,
      name: tag.name,
      createdAt: Math.floor(new Date(tag.createdAt).getTime() / 1000),
    })),
    provenance: {
      metadata: "legacy-current-public-behavior",
      body: "legacy-public-content",
    },
  };
  return { ...source, publicSnapshotJson, publicSlug, publicTags };
}
