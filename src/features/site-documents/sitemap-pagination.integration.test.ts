import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { PublicPostSnapshot } from "@/lib/db/schema/posts.table";
import { buildSitemapXml } from "./service/site-documents.service";

const publicSeconds = Date.parse("2020-01-01T00:00:00Z") / 1000;
const updatedSeconds = Date.parse("2021-01-01T00:00:00Z") / 1000;

async function seedPosts(count: number) {
  const statements = Array.from({ length: count }, (_, index) => {
    const id = index + 1;
    const snapshot: PublicPostSnapshot = {
      version: 1,
      title: `Accepted A ${id}`,
      summary: null,
      slug: `accepted-a-${id}`,
      readTimeInMinutes: 1,
      // All but the newest Post tie across the 500-row batch boundary.
      publishedAt: publicSeconds + (id === count ? 86_400 : 0),
      updatedAt: updatedSeconds,
      contentJson: null,
      category: null,
      tags: [],
      provenance: { metadata: "publication", body: "publication" },
    };
    return env.DB.prepare(
      "INSERT INTO posts (id, title, slug, public_slug, public_snapshot_json, status, visibility, published_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(
      id,
      `Editable B secret ${id}`,
      `editable-b-secret-${id}`,
      snapshot.slug,
      JSON.stringify(snapshot),
      "published",
      "public",
      Date.parse("2040-01-01T00:00:00Z") / 1000,
      Date.parse("2041-01-01T00:00:00Z") / 1000,
    );
  });
  for (let offset = 0; offset < statements.length; offset += 50) {
    await env.DB.batch(statements.slice(offset, offset + 50));
  }
}

describe("sitemap D1 pagination", () => {
  it.each([
    499, 500, 501,
  ])("emits every public A exactly once for %i Posts, including the full-batch follow-up query", async (count) => {
    await seedPosts(count);
    const xml = await buildSitemapXml({ ...env, DOMAIN: "sitemap.example" });
    const locations = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)]
      .map((match) => match[1])
      .filter((location) => location.includes("/post/"));
    expect(locations).toEqual(
      Array.from(
        { length: count },
        (_, index) =>
          `https://sitemap.example/post/accepted-a-${count - index}`,
      ),
    );
    expect(new Set(locations).size).toBe(count);
    expect(
      xml.match(/<lastmod>2021-01-01T00:00:00\.000Z<\/lastmod>/g),
    ).toHaveLength(count);
    expect(xml).not.toContain("editable-b-secret");
    expect(xml).not.toContain("2040");
    expect(xml).not.toContain("2041");
  });
});
