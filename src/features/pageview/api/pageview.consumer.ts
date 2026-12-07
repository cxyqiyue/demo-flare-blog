import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { PageViewsTable, PostsTable } from "@/lib/db/schema";
import type { PageviewMessage } from "@/lib/queue/queue.schema";

export async function handlePageviewMessages(
  context: { env: Env },
  batch: Array<PageviewMessage["data"]>,
) {
  if (batch.length === 0) return;
  const db = getDb(context.env);
  // Check existence inside the INSERT: a preflight lookup would leave a
  // foreign-key race if a Post were deleted between the two statements.
  const queued = sql.join(
    batch.map(
      (item) =>
        sql`SELECT ${item.postId} AS post_id, ${item.visitorHash} AS visitor_hash`,
    ),
    sql` UNION ALL `,
  );
  await db.run(sql`
    INSERT INTO ${PageViewsTable} (post_id, visitor_hash)
    SELECT queued.post_id, queued.visitor_hash
    FROM (${queued}) AS queued
    INNER JOIN ${PostsTable} ON ${PostsTable.id} = queued.post_id
  `);
}
