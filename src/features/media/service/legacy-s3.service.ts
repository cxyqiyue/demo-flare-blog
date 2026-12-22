import { sql } from "drizzle-orm";
import { resolveSystemConfig } from "@/features/config/service/config.service";
import {
  fetchS3ImageStream,
  resolveValidatedS3Config,
} from "@/features/image-hosting/s3/s3-upload";
import { normalizeMediaIdentity } from "../utils/post-media-access";
import { mediaProviderIdentity } from "./media-provider.service";

type Candidate = {
  id: number;
  fileName: string;
  key: string;
  url: string;
  mime: string;
  size: number;
  created: number;
  reserved: number;
};

type Status =
  | "ready"
  | "blocked"
  | "missing-config"
  | "unavailable"
  | "mismatch";

// Both preview and the write guard must see the same page and reservations.
function candidates(after: number) {
  return sql`SELECT m.id, m.file_name AS fileName, m.key, m.url,
    m.mime_type AS mime, m.size_in_bytes AS size, m.created_at AS created,
    EXISTS (SELECT 1 FROM media_deletion_ledger d WHERE d.media_id = m.id
      OR (d.provider = 's3' AND (d.key = m.key OR d.object_key = m.key OR d.target_key = m.key))) AS reserved
    FROM media m WHERE m.provider = 's3' AND m.provider_identity IS NULL
      AND m.mime_type LIKE 'image/%' AND m.id > ${after}
    ORDER BY m.id LIMIT 11`;
}

function eligible(row: Candidate) {
  return (
    !row.reserved &&
    Number.isSafeInteger(row.size) &&
    row.size > 0 &&
    /^image\/[a-z0-9.+-]+$/i.test(row.mime) &&
    normalizeMediaIdentity("s3", row.key)?.key === row.key &&
    new TextEncoder().encode(row.key).length <= 1024 &&
    !/[?#%]/.test(row.key) &&
    row.key.split("/").every((part) => part && part.trim() === part)
  );
}

async function inspect(
  row: Candidate,
  cfg: ReturnType<typeof resolveValidatedS3Config>,
): Promise<{ status: Status; etag?: string | null; modified?: string | null }> {
  if (!eligible(row)) return { status: "blocked" };
  if (!cfg) return { status: "missing-config" };
  try {
    const result = await fetchS3ImageStream(cfg, row.key, { method: "HEAD" });
    if (result.error || result.data.status !== 200)
      return { status: "unavailable" };
    const headers = result.data.headers;
    const type = headers
      .get("content-type")
      ?.split(";")[0]
      ?.trim()
      .toLowerCase();
    if (
      headers.get("content-length") !== String(row.size) ||
      type !== row.mime.toLowerCase()
    )
      return { status: "mismatch" };
    const etag = headers.get("etag");
    const modified = headers.get("last-modified");
    const strong = etag && /^"[!#-~]+"$/.test(etag);
    const dated =
      modified &&
      Number.isFinite(Date.parse(modified)) &&
      new Date(modified).toUTCString() === modified;
    if (!strong && !dated) return { status: "blocked" };
    return { status: "ready", etag, modified };
  } catch {
    return { status: "unavailable" };
  }
}

async function fingerprint(batch: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(batch));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** Super-admin only. The owner must first attest that the S3 connection is unchanged. */
export async function reconcileLegacyS3(
  context: DbContext,
  input: { after: number; confirm?: string },
) {
  const { db, env } = context;
  const { after, confirm } = input;
  if (!Number.isSafeInteger(after) || after < 0)
    throw new Error("Invalid cursor");
  const state = await db.query.SystemConfigTable.findFirst();
  const config = resolveSystemConfig(state?.configJson);
  const cfg = resolveValidatedS3Config(config.imageHosting?.s3);
  const identity = await mediaProviderIdentity(env, "s3", config);
  const page = await db.all<Candidate>(candidates(after));
  const batch = page.slice(0, 10);
  const next = page.length > 10 ? batch[9].id : null;
  const checks: Awaited<ReturnType<typeof inspect>>[] = [];
  for (const row of batch) checks.push(await inspect(row, cfg));
  const rows = batch.map(({ id, fileName }, i) => ({
    id,
    fileName,
    status: checks[i].status,
  }));
  const ready = rows
    .filter((item) => item.status === "ready")
    .map((item) => item.id);
  const confirmation =
    state && identity && ready.length
      ? await fingerprint([
          "legacy-s3-v1",
          state.id,
          state.version,
          identity,
          after,
          batch,
          checks,
        ])
      : null;
  if (confirm === undefined)
    return { rows, next, confirmation, updated: 0, stale: false };
  const stale = { rows, next, confirmation: null, updated: 0, stale: true };
  if (!state || !identity || !confirmation || confirm !== confirmation)
    return stale;

  // Snapshot the page before any updates. A single changed row, deletion reservation
  // or config revision invalidates the entire batch, including all ready rows.
  const updated = await db.all<{ id: number }>(sql`
    WITH page AS MATERIALIZED (${candidates(after)}),
    current_batch AS MATERIALIZED (SELECT * FROM page ORDER BY id LIMIT 10),
    valid AS MATERIALIZED (
      SELECT EXISTS (SELECT 1 FROM system_config WHERE id = ${state.id} AND version = ${state.version})
        AND (SELECT count(*) FROM current_batch) = ${batch.length}
        AND NOT EXISTS (
          SELECT 1 FROM json_each(${JSON.stringify(batch)}) b
          LEFT JOIN current_batch m ON m.id = json_extract(b.value, '$.id')
          WHERE m.id IS NULL OR m.key IS NOT json_extract(b.value, '$.key')
            OR m.url IS NOT json_extract(b.value, '$.url')
            OR m.fileName IS NOT json_extract(b.value, '$.fileName')
            OR m.mime IS NOT json_extract(b.value, '$.mime')
            OR m.size IS NOT json_extract(b.value, '$.size')
            OR m.created IS NOT json_extract(b.value, '$.created')
            OR m.reserved IS NOT json_extract(b.value, '$.reserved')
        ) AS unchanged
    )
    UPDATE media SET provider_identity = ${identity}
    WHERE provider = 's3' AND provider_identity IS NULL
      AND id IN (SELECT value FROM json_each(${JSON.stringify(ready)}))
      AND (SELECT unchanged FROM valid)
    RETURNING id
  `);
  if (updated.length !== ready.length) return stale;
  return {
    rows,
    next,
    confirmation: null,
    updated: updated.length,
    stale: false,
  };
}
