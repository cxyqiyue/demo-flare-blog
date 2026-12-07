import { z } from "zod";
import {
  IMPORT_EXPORT_R2_KEYS,
  TaskProgressSchema,
} from "@/features/import-export/import-export.schema";

interface ProgressRow {
  task_id: string;
  type: string;
  progress_json: string;
  created_at: number;
  updated_at: number;
}

// Unknown/legacy shapes may still own recovery work. They are never TTL-only garbage.
const CheckpointSchema = z
  .object({
    phase: z.enum(["completed", "rolled-back"]),
    saveToken: z.string().min(1),
    checkpointToken: z.string().min(1),
    commitToken: z.string().min(1).optional(),
    postId: z.number().int().positive(),
    slug: z.string(),
    title: z.string(),
    warnings: z.array(z.string()),
    expectedContent: z.string().nullable(),
    expectedPublic: z.string().nullable(),
    authorId: z.string().nullable(),
    mediaKeys: z.array(z.string()),
    taskId: z.string().min(1),
    entryId: z.string(),
    expectedMetadata: z.record(z.string(), z.unknown()),
  })
  .strict();
const CommentSchema = z.object({ id: z.number().int().positive() }).strict();
const ParentSchema = TaskProgressSchema.extend({
  total: z.number().int().nonnegative(),
  completed: z.number().int().nonnegative(),
}).strict();

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function familyPrefixes(taskId: string) {
  const tuple = `${JSON.stringify([taskId]).slice(0, -1)},`;
  return [`restore:${tuple}`, `restore-comment:${tuple}`];
}

// Use the canonical key as well as the embedded owner: a corrupt/mismatched child
// must block its identifiable family instead of leaving the parent orphaned.
const FAMILY = `task_id = ?
  OR substr(task_id, 1, length(?)) = ?
  OR substr(task_id, 1, length(?)) = ?
  OR CASE WHEN json_valid(progress_json) THEN json_extract(progress_json, '$.taskId') = ? ELSE 0 END`;
function familyValues(taskId: string) {
  const [checkpoint, comment] = familyPrefixes(taskId);
  return [taskId, checkpoint, checkpoint, comment, comment, taskId];
}

interface FamilySafety {
  rolledBackPostIds: number[];
  rolledBackMediaKeys: string[];
}

function safeFamily(
  parent: ProgressRow,
  rows: ProgressRow[],
  cutoff: number,
): FamilySafety | null {
  if (
    rows.some(
      (row) => !Number.isFinite(row.updated_at) || row.updated_at >= cutoff,
    )
  )
    return null;
  const parsed = ParentSchema.safeParse(parseJson(parent.progress_json));
  if (!parsed.success) return null;
  const progress = parsed.data;
  if (
    !["completed", "failed"].includes(progress.status) ||
    progress.cleanup?.state !== "completed" ||
    progress.cleanup.archiveKey !==
      (parent.type === "import"
        ? IMPORT_EXPORT_R2_KEYS.importZip(parent.task_id)
        : IMPORT_EXPORT_R2_KEYS.exportZip(parent.task_id)) ||
    (progress.startup && progress.startup.workflowId !== parent.task_id)
  )
    return null;

  const completedEntries = new Set<string>();
  const comments: { entryId: string }[] = [];
  const safety: FamilySafety = {
    rolledBackPostIds: [],
    rolledBackMediaKeys: [],
  };
  for (const row of rows) {
    if (row.task_id === parent.task_id) continue;
    if (parent.type !== "import") return null;
    if (row.type === "import-checkpoint") {
      const checkpoint = CheckpointSchema.safeParse(
        parseJson(row.progress_json),
      );
      if (!checkpoint.success) return null;
      const value = checkpoint.data;
      if (
        value.taskId !== parent.task_id ||
        row.task_id !==
          `restore:${JSON.stringify([parent.task_id, value.entryId])}`
      )
        return null;
      const entry = [...new TextEncoder().encode(value.entryId)]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
      if (
        value.mediaKeys.some(
          (key) => !key.startsWith(`restored/${parent.task_id}/${entry}/`),
        )
      )
        return null;
      if (value.phase === "completed") completedEntries.add(value.entryId);
      else {
        safety.rolledBackPostIds.push(value.postId);
        safety.rolledBackMediaKeys.push(...value.mediaKeys);
      }
    } else if (row.type === "import-comment") {
      const tuple = row.task_id.startsWith("restore-comment:")
        ? parseJson(row.task_id.slice("restore-comment:".length))
        : null;
      if (
        !Array.isArray(tuple) ||
        tuple.length !== 3 ||
        tuple[0] !== parent.task_id ||
        typeof tuple[1] !== "string" ||
        !Number.isSafeInteger(tuple[2]) ||
        tuple[2] <= 0 ||
        row.task_id !== `restore-comment:${JSON.stringify(tuple)}` ||
        !CommentSchema.safeParse(parseJson(row.progress_json)).success
      )
        return null;
      comments.push({ entryId: tuple[1] });
    } else return null;
  }
  if (comments.some((comment) => !completedEntries.has(comment.entryId)))
    return null;
  return safety;
}

/** Only locally proven terminal families are reclaimed; no remote cleanup is attempted. */
export async function cleanupTerminalTaskProgress(
  env: Env,
  cutoff: number,
): Promise<void> {
  const parents = await env.DB.prepare(
    "SELECT task_id FROM task_progress WHERE type IN ('import', 'export') AND updated_at < ?",
  )
    .bind(cutoff)
    .all<{ task_id: string }>();
  for (const candidate of parents.results) {
    const values = familyValues(candidate.task_id);
    const { results: rows } = await env.DB.prepare(
      `SELECT task_id, type, progress_json, created_at, updated_at FROM task_progress WHERE ${FAMILY}`,
    )
      .bind(...values)
      .all<ProgressRow>();
    const parent = rows.find((row) => row.task_id === candidate.task_id);
    if (!parent || !["import", "export"].includes(parent.type)) continue;
    const safety = safeFamily(parent, rows, cutoff);
    if (!safety) continue;
    const snapshot = JSON.stringify(rows);

    // The materialized list and all state checks share one atomic statement.
    // Recheck additions, same-second rewrites, pending media deletion and reservations;
    // a changed family is retained as a whole for the next pass/recovery attempt.
    await env.DB.prepare(`WITH eligible AS MATERIALIZED (
      SELECT task_id FROM task_progress WHERE (${FAMILY})
      AND (SELECT count(*) FROM task_progress WHERE ${FAMILY}) = json_array_length(?)
      AND NOT EXISTS (
        SELECT 1 FROM json_each(?) expected
        LEFT JOIN task_progress actual ON actual.task_id = json_extract(expected.value, '$.task_id')
        WHERE actual.task_id IS NULL
          OR actual.type IS NOT json_extract(expected.value, '$.type')
          OR actual.progress_json IS NOT json_extract(expected.value, '$.progress_json')
          OR actual.created_at IS NOT json_extract(expected.value, '$.created_at')
          OR actual.updated_at IS NOT json_extract(expected.value, '$.updated_at')
      )
      AND NOT EXISTS (SELECT 1 FROM posts WHERE id IN (SELECT value FROM json_each(?)))
      AND NOT EXISTS (
        SELECT 1 FROM json_each(?) media
        WHERE NOT EXISTS (
          SELECT 1 FROM media_deletion_ledger ledger
          WHERE ledger.provider = 'r2' AND ledger.key = media.value
            AND ledger.object_key = media.value AND ledger.state = 'done'
        )
      )
    ) DELETE FROM task_progress WHERE task_id IN (SELECT task_id FROM eligible)`)
      .bind(
        ...values,
        ...values,
        snapshot,
        snapshot,
        JSON.stringify(safety.rolledBackPostIds),
        JSON.stringify(safety.rolledBackMediaKeys),
      )
      .run();
  }
}
