import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import { WorkflowEntrypoint } from "cloudflare:workers";
import { isPublishDateDue, toUTCMidnight } from "@/features/posts/utils/date";
import { calculatePostHash } from "@/features/posts/utils/sync";
import * as SubscriptionService from "@/features/subscription/service/subscription.service";
import { getDb } from "@/lib/db";
import {
  fetchPost,
  invalidatePostCaches,
  isCurrentPublication,
  upsertPostSearchIndex,
} from "./helpers";

type Params = ScheduledPublishWorkflowParams;

export class ScheduledPublishWorkflow extends WorkflowEntrypoint<Env, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    const { postId, generation, publishedAt } = event.payload;
    await step.sleepUntil(
      "sleep until publish date",
      toUTCMidnight(new Date(publishedAt)),
    );
    const current = async () => {
      const post = await fetchPost(this.env, postId);
      return isCurrentPublication(post, generation) &&
        post?.publishedAt?.toISOString().slice(0, 10) ===
          publishedAt.slice(0, 10) &&
        isPublishDateDue(post.publishedAt)
        ? post
        : null;
    };
    await step.do("invalidate caches", async () => {
      const post = await current();
      if (post) await invalidatePostCaches(this.env, post.slug);
    });
    await step.do("update search index", async () => {
      const post = await current();
      if (!post) return;
      const result = await upsertPostSearchIndex(this.env, post);
      if (result.flushPromise) this.ctx.waitUntil(result.flushPromise);
    });
    await step.do("notify subscribers", async () => {
      const post = await current();
      if (!post || post.visibility !== "public") return;
      const contentHash = await calculatePostHash({
        ...post,
        contentJson: post.publicContentJson,
        tagIds: post.tags.map((tag) => tag.id),
      });
      if (!(await current())) return;
      await SubscriptionService.notifySubscribersOfNewPost(
        { db: getDb(this.env), env: this.env },
        { id: post.id, title: post.title, slug: post.slug, contentHash, publicationGeneration: post.publicationGeneration },
      );
    });
  }
}
