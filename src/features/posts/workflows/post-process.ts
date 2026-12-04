import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import { WorkflowEntrypoint } from "cloudflare:workers";
import * as CacheService from "@/features/cache/cache.service";
import { mediaOwnOrigins } from "@/features/media/service/post-media-access.service";
import * as PostRepo from "@/features/posts/data/posts.data";
import { POST_RENDER_VERSION } from "@/features/posts/render-version";
import { POSTS_CACHE_KEYS } from "@/features/posts/schema/posts.schema";
import * as PostService from "@/features/posts/services/posts.service";
import { highlightCodeBlocks } from "@/features/posts/utils/content";
import { isPublishDateDue } from "@/features/posts/utils/date";
import { calculatePostHash } from "@/features/posts/utils/sync";
import * as SearchService from "@/features/search/service/search.service";
import * as SubscriptionService from "@/features/subscription/service/subscription.service";
import { getDb } from "@/lib/db";
import {
  fetchPost,
  invalidatePostCaches,
  isCurrentPublication,
  upsertPostSearchIndex,
} from "./helpers";

type Params = PostProcessWorkflowParams;

export class PostProcessWorkflow extends WorkflowEntrypoint<Env, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    const { postId, generation, isPublished } = event.payload;
    const current = async () => {
      const post = await fetchPost(this.env, postId);
      return isCurrentPublication(post, generation, isPublished) ? post : null;
    };
    const initialPost = await step.do("check publication generation", current);
    if (!initialPost) return;

    if (!isPublished) {
      await step.do("remove from search index", async () => {
        if (!(await current())) return;
        await SearchService.deleteIndex(
          { env: this.env },
          { id: postId },
          { immediate: true, generation: generation ?? 0 },
        );
        // If a new publication raced the asynchronous index write, restore it.
        const latest = await fetchPost(this.env, postId);
        if (
          latest?.status === "published" &&
          isPublishDateDue(latest.publishedAt)
        ) {
          const result = await upsertPostSearchIndex(this.env, latest);
          if (result.flushPromise) await result.flushPromise;
        }
      });
      await step.do("invalidate caches", async () => {
        const post = await current();
        if (!post) return;
        await invalidatePostCaches(this.env, post.slug);
        if (await current())
          await CacheService.deleteKey(
            { env: this.env },
            POSTS_CACHE_KEYS.syncHash(postId),
          );
      });
      return;
    }

    await step.do("build public content", async () => {
      const post = await current();
      if (!post) return;
      // Only the body selected by Publish is processed. Later editor saves
      // cannot become public through a delayed worker reading editable content.
      const source = post.publicContentJson;
      const highlighted = source ? await highlightCodeBlocks(source) : null;
      const committed = await PostRepo.updatePublicContentSnapshot(
        getDb(this.env),
        postId,
        highlighted,
        POST_RENDER_VERSION,
        {
          generation: generation ?? 0,
          ownOrigins: mediaOwnOrigins(this.env),
          sourceContent: source,
        },
      );
      if (committed)
        await invalidatePostCaches(
          this.env,
          committed.publicSlug ?? committed.slug,
        );
    });

    const updatedPost = await step
      .do(
        `generate summary for post ${postId}`,
        { retries: { limit: 3, delay: "5 seconds", backoff: "exponential" } },
        async () => {
          if (!(await current())) return null;
          const result = await PostService.generateSummaryByPostId({
            context: {
              db: getDb(this.env),
              env: this.env,
              executionCtx: this.ctx,
            },
            postId,
            generation: generation ?? 0,
          });
          return result.error ? null : result.data;
        },
      )
      .catch((error) => {
        console.error("Publication summary generation failed", postId, error);
        return null;
      });

    await step.do("update search index", async () => {
      const post = await current();
      if (!post) return;
      if (!isPublishDateDue(post.publishedAt)) return;
      const result = await upsertPostSearchIndex(this.env, post);
      if (result.flushPromise) this.ctx.waitUntil(result.flushPromise);
    });

    if (updatedPost && updatedPost.summary !== initialPost.summary) {
      await step.do("invalidate caches after summary", async () => {
        const post = await current();
        if (post && isPublishDateDue(post.publishedAt))
          await invalidatePostCaches(this.env, post.slug);
      });
    }

    await step.do("update sync hash", async () => {
      const post = await current();
      if (!post) return;
      const hash = await calculatePostHash({
        ...post,
        contentJson: post.publicContentJson,
        tagIds: post.tags.map((tag) => tag.id),
      });
      if (await current())
        await CacheService.set(
          { env: this.env },
          POSTS_CACHE_KEYS.syncHash(postId),
          hash,
        );
    });

    if (event.payload.isFuturePost) return;
    await step.do("notify subscribers", async () => {
      const post = await current();
      if (
        !post ||
        post.visibility !== "public" ||
        !isPublishDateDue(post.publishedAt)
      )
        return;
      const contentHash = await calculatePostHash({
        ...post,
        contentJson: post.publicContentJson,
        tagIds: post.tags.map((tag) => tag.id),
      });
      if (!(await current())) return;
      await SubscriptionService.notifySubscribersOfNewPost(
        { db: getDb(this.env), env: this.env },
        {
          id: post.id,
          title: post.title,
          slug: post.slug,
          contentHash,
          publicationGeneration: post.publicationGeneration,
        },
      );
    });
  }
}
