import {
  AgentApiError,
  type AgentScope,
  type KeyInput,
  ScopeSchema,
} from "./contracts";

export const KEY_LIFETIME_MS = 86400000;
export const PAIR_LIFETIME_MS = 600000;
export const MAX_ACTIVE_KEYS = 10;
export interface KeyRow {
  id: string;
  owner_id: string;
  name: string;
  prefix: string;
  secret_hash: string;
  scopes: string;
  request_id: string;
  created_at: number;
  expires_at: number | null;
  revoked_at: number | null;
  last_used_at: number | null;
}
export interface PairRow {
  id: string;
  owner_id: string;
  name: string;
  code_hash: string;
  scopes: string;
  lifetime_days: number | null;
  request_id: string;
  claim_request_id: string | null;
  key_id: string | null;
  state: "pending" | "claiming" | "issued" | "cancelled" | "failed";
  created_at: number;
  expires_at: number;
  claimed_at: number | null;
}
export async function digestSecret(secret: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret),
  );
  return Array.from(new Uint8Array(bytes), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
}
export function constantTimeEqual(a: string, b: string): boolean {
  let difference = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    difference |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return difference === 0;
}
function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
}
export async function generateKey() {
  const id = randomHex(12);
  const token = `afk_${id}.${randomHex(32)}`;
  return {
    id,
    token,
    prefix: `afk_${id.slice(0, 8)}`,
    hash: await digestSecret(token),
  };
}
export function generatePairingCode(): string {
  // 32 independent symbols from a 32-character alphabet = 160 random bits.
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const values = crypto.getRandomValues(new Uint8Array(32));
  const text = Array.from(values, (value) => alphabet[value & 31]).join("");
  return `PAIR-${text.match(/.{4}/g)?.join("-")}`;
}
export function normalizePairingCode(code: string): string {
  return code.trim().toUpperCase().replace(/[\s-]/g, "");
}
export function readScopes(serialized: string): AgentScope[] {
  try {
    const value: unknown = JSON.parse(serialized);
    if (!Array.isArray(value)) return [];
    return [
      ...new Set(
        value.filter(
          (item): item is AgentScope => ScopeSchema.safeParse(item).success,
        ),
      ),
    ];
  } catch {
    return [];
  }
}
export function keyDto(row: KeyRow) {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: readScopes(row.scopes),
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    lastUsedAt: row.last_used_at,
  };
}
export function pairDto(row: PairRow, now = Date.now()) {
  return {
    id: row.id,
    name: row.name,
    scopes: readScopes(row.scopes),
    lifetimeDays: row.lifetime_days,
    state:
      row.state === "pending" && row.expires_at <= now
        ? ("expired" as const)
        : row.state,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    claimedAt: row.claimed_at,
    keyId: row.key_id,
  };
}

/** Guard each write using live D1 state, independently of cookie/session caches. */
const LIVE_ACTOR = `(SELECT 1 FROM user u WHERE u.id = ? AND lower(trim(u.email)) = ? AND (COALESCE(u.banned, 0) = 0 OR (u.ban_expires IS NOT NULL AND u.ban_expires <= ?)))`;
const ACTIVE_COUNT = `(SELECT count(*) FROM agent_api_keys k WHERE k.owner_id = ? AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > ?))`;
const CANCELLED = `(SELECT 1 FROM agent_connection_cancellations WHERE owner_id = ? AND request_id = ?)`;
export class AgentConnectionStore {
  constructor(
    private readonly db: D1Database,
    private readonly superAdminEmail: string,
    private readonly clock = Date.now,
  ) {}
  private live(ownerId: string, now: number) {
    return [ownerId, this.superAdminEmail.trim().toLowerCase(), now];
  }
  async findKey(id: string) {
    return this.db
      .prepare("SELECT * FROM agent_api_keys WHERE id = ?")
      .bind(id)
      .first<KeyRow>();
  }
  async listKeys(ownerId: string) {
    const rows = await this.db
      .prepare(
        "SELECT * FROM agent_api_keys WHERE owner_id = ? ORDER BY (revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)) DESC, created_at DESC LIMIT 100",
      )
      .bind(ownerId, this.clock())
      .all<KeyRow>();
    return rows.results.map(keyDto);
  }
  async receipt(ownerId: string, requestId: string) {
    if (
      await this.db
        .prepare(
          `SELECT 1 FROM agent_connection_cancellations WHERE owner_id = ? AND request_id = ?`,
        )
        .bind(ownerId, requestId)
        .first()
    )
      return { state: "cancelled" as const };
    const key = await this.db
      .prepare(
        "SELECT * FROM agent_api_keys WHERE owner_id = ? AND request_id = ?",
      )
      .bind(ownerId, requestId)
      .first<KeyRow>();
    const pairing = await this.db
      .prepare(
        "SELECT * FROM agent_pairings WHERE owner_id = ? AND request_id = ?",
      )
      .bind(ownerId, requestId)
      .first<PairRow>();
    return key
      ? { state: "issued", key: keyDto(key) }
      : pairing
        ? {
            state: pairDto(pairing, this.clock()).state,
            pairing: pairDto(pairing, this.clock()),
          }
        : { state: "not_found" };
  }
  /** Tombstone first, then compensate any completed issuance in the same D1 transaction. */
  async cancelReceipt(ownerId: string, requestId: string) {
    const now = this.clock();
    await this.db.batch([
      this.db
        .prepare(
          "INSERT OR IGNORE INTO agent_connection_cancellations (owner_id, request_id, cancelled_at) VALUES (?, ?, ?)",
        )
        .bind(ownerId, requestId, now),
      this.db
        .prepare(
          "UPDATE agent_api_keys SET revoked_at = COALESCE(revoked_at, ?) WHERE owner_id = ? AND (request_id = ? OR id IN (SELECT key_id FROM agent_pairings WHERE owner_id = ? AND request_id = ?))",
        )
        .bind(now, ownerId, requestId, ownerId, requestId),
      this.db
        .prepare(
          "UPDATE agent_pairings SET state = 'cancelled' WHERE owner_id = ? AND request_id = ?",
        )
        .bind(ownerId, requestId),
    ]);
    return { state: "cancelled" as const, requestId };
  }
  async revoke(ownerId: string, id: string) {
    const result = await this.db
      .prepare(
        "UPDATE agent_api_keys SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ? AND owner_id = ? RETURNING id",
      )
      .bind(this.clock(), id, ownerId)
      .first<{ id: string }>();
    if (!result)
      throw new AgentApiError("KEY_NOT_FOUND", 404, "Connection not found.");
    return { id: result.id, revoked: true };
  }
  async touch(id: string) {
    await this.db
      .prepare(
        "UPDATE agent_api_keys SET last_used_at = ? WHERE id = ? AND revoked_at IS NULL",
      )
      .bind(this.clock(), id)
      .run();
  }
  async mint(ownerId: string, input: KeyInput) {
    if ((await this.receipt(ownerId, input.requestId)).state !== "not_found")
      throw new AgentApiError(
        "RECEIPT_EXISTS",
        409,
        "This request was already processed. Query its receipt; the secret cannot be retrieved again.",
      );
    const now = this.clock();
    const key = await generateKey();
    let row: KeyRow | null;
    try {
      row = await this.db
        .prepare(`INSERT INTO agent_api_keys (id, owner_id, name, prefix, secret_hash, scopes, request_id, created_at, expires_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS ${LIVE_ACTOR} AND ${ACTIVE_COUNT} < ? AND NOT EXISTS ${CANCELLED} AND NOT EXISTS (SELECT 1 FROM agent_pairings WHERE owner_id = ? AND request_id = ?) RETURNING *`)
        .bind(
          key.id,
          ownerId,
          input.name,
          key.prefix,
          key.hash,
          JSON.stringify(input.scopes),
          input.requestId,
          now,
          input.lifetimeDays === null ? null : now + input.lifetimeDays * KEY_LIFETIME_MS,
          ...this.live(ownerId, now),
          ownerId,
          now,
          MAX_ACTIVE_KEYS,
          ownerId,
          input.requestId,
          ownerId,
          input.requestId,
        )
        .first<KeyRow>();
    } catch {
      throw new AgentApiError(
        "RECEIPT_UNKNOWN",
        503,
        "Issuance receipt is unknown. Query this request's receipt before taking another action.",
        { requestId: input.requestId },
      );
    }
    if (!row)
      throw new AgentApiError(
        "ISSUANCE_NOT_ALLOWED",
        409,
        "The request was cancelled, already processed, or the account is ineligible or has ten active keys.",
      );
    return { key: keyDto(row), token: key.token };
  }
  async createPairing(ownerId: string, input: KeyInput) {
    if ((await this.receipt(ownerId, input.requestId)).state !== "not_found")
      throw new AgentApiError(
        "RECEIPT_EXISTS",
        409,
        "Query the existing receipt. A pairing code is displayed only once.",
      );
    const now = this.clock();
    const id = crypto.randomUUID();
    const code = generatePairingCode();
    const hash = await digestSecret(normalizePairingCode(code));
    try {
      await this.db.batch([
        this.db
          .prepare(
            `UPDATE agent_pairings SET state = 'cancelled' WHERE owner_id = ? AND state IN ('pending', 'claiming') AND NOT EXISTS ${CANCELLED} AND NOT EXISTS (SELECT 1 FROM agent_api_keys WHERE owner_id = ? AND request_id = ?) AND NOT EXISTS (SELECT 1 FROM agent_pairings WHERE owner_id = ? AND request_id = ?)`,
          )
          .bind(
            ownerId,
            ownerId,
            input.requestId,
            ownerId,
            input.requestId,
            ownerId,
            input.requestId,
          ),
        this.db
          .prepare(`INSERT INTO agent_pairings (id, owner_id, name, code_hash, scopes, lifetime_days, request_id, state, created_at, expires_at)
          SELECT ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ? WHERE EXISTS ${LIVE_ACTOR} AND ${ACTIVE_COUNT} < ? AND NOT EXISTS ${CANCELLED} AND NOT EXISTS (SELECT 1 FROM agent_api_keys WHERE owner_id = ? AND request_id = ?)`)
          .bind(
            id,
            ownerId,
            input.name,
            hash,
            JSON.stringify(input.scopes),
            input.lifetimeDays,
            input.requestId,
            now,
            now + PAIR_LIFETIME_MS,
            ...this.live(ownerId, now),
            ownerId,
            now,
            MAX_ACTIVE_KEYS,
            ownerId,
            input.requestId,
            ownerId,
            input.requestId,
          ),
      ]);
    } catch {
      throw new AgentApiError(
        "RECEIPT_UNKNOWN",
        503,
        "Pairing receipt is unknown. Query this request's receipt before regenerating.",
        { requestId: input.requestId },
      );
    }
    const pairing = await this.getPairing(ownerId, id);
    if (!pairing)
      throw new AgentApiError(
        "ISSUANCE_NOT_ALLOWED",
        409,
        "The request was cancelled, already processed, or the account is ineligible or has ten active keys.",
      );
    return { pairing: pairDto(pairing, now), code };
  }
  async getPairing(ownerId: string, id: string) {
    return this.db
      .prepare("SELECT * FROM agent_pairings WHERE id = ? AND owner_id = ?")
      .bind(id, ownerId)
      .first<PairRow>();
  }
  async cancelPairing(ownerId: string, id: string) {
    const row = await this.db
      .prepare(
        "UPDATE agent_pairings SET state = 'cancelled' WHERE id = ? AND owner_id = ? AND state = 'pending' RETURNING *",
      )
      .bind(id, ownerId)
      .first<PairRow>();
    const result = row ?? (await this.getPairing(ownerId, id));
    if (!result)
      throw new AgentApiError("PAIRING_NOT_FOUND", 404, "Pairing not found.");
    return pairDto(result, this.clock());
  }
  private async byCode(code: string) {
    return this.db
      .prepare("SELECT * FROM agent_pairings WHERE code_hash = ?")
      .bind(await digestSecret(normalizePairingCode(code)))
      .first<PairRow>();
  }
  async pairingForCode(code: string) {
    return this.byCode(code);
  }
  async exchangeStatus(code: string, requestId: string) {
    const row = await this.byCode(code);
    if (!row)
      throw new AgentApiError("PAIRING_NOT_FOUND", 404, "Pairing not found.");
    return {
      ...pairDto(row, this.clock()),
      requestMatches: row.claim_request_id === requestId,
    };
  }
  async exchange(code: string, requestId: string) {
    const pair = await this.byCode(code);
    const now = this.clock();
    if (!pair)
      throw new AgentApiError("PAIRING_NOT_FOUND", 404, "Pairing not found.");
    if (pair.state !== "pending" || pair.expires_at <= now)
      throw new AgentApiError(
        "PAIRING_UNAVAILABLE",
        409,
        "Pairing expired or was already claimed. Query status before creating another.",
      );
    const key = await generateKey();
    let results: D1Result[];
    try {
      results = await this.db.batch([
        this.db
          .prepare(
            `UPDATE agent_pairings SET state = 'claiming', claim_request_id = ?, claimed_at = ? WHERE id = ? AND state = 'pending' AND expires_at > ? AND EXISTS ${LIVE_ACTOR} AND ${ACTIVE_COUNT} < ?`,
          )
          .bind(
            requestId,
            now,
            pair.id,
            now,
            ...this.live(pair.owner_id, now),
            pair.owner_id,
            now,
            MAX_ACTIVE_KEYS,
          ),
        this.db
          .prepare(`INSERT INTO agent_api_keys (id, owner_id, name, prefix, secret_hash, scopes, request_id, created_at, expires_at)
          SELECT ?, owner_id, name, ?, ?, scopes, ?, ?, ? FROM agent_pairings WHERE id = ? AND state = 'claiming' AND claim_request_id = ? AND key_id IS NULL AND EXISTS ${LIVE_ACTOR} AND ${ACTIVE_COUNT} < ?`)
          .bind(
            key.id,
            key.prefix,
            key.hash,
            `pair:${pair.id}`,
            now,
            pair.lifetime_days === null ? null : now + pair.lifetime_days * KEY_LIFETIME_MS,
            pair.id,
            requestId,
            ...this.live(pair.owner_id, now),
            pair.owner_id,
            now,
            MAX_ACTIVE_KEYS,
          ),
        this.db
          .prepare(
            "UPDATE agent_pairings SET state = CASE WHEN EXISTS (SELECT 1 FROM agent_api_keys WHERE id = ?) THEN 'issued' ELSE 'failed' END, key_id = (SELECT id FROM agent_api_keys WHERE id = ?) WHERE id = ? AND state = 'claiming' AND claim_request_id = ?",
          )
          .bind(key.id, key.id, pair.id, requestId),
      ]);
    } catch {
      throw new AgentApiError(
        "RECEIPT_UNKNOWN",
        503,
        "Exchange receipt is unknown. Query pairing status with the same code and requestId. Do not exchange again.",
      );
    }
    if (results[1]?.meta.changes !== 1)
      throw new AgentApiError(
        "PAIRING_UNAVAILABLE",
        409,
        "Pairing was claimed, cancelled, expired, or the account is no longer eligible. Query status.",
      );
    const row = await this.findKey(key.id);
    if (!row)
      throw new AgentApiError(
        "RECEIPT_UNKNOWN",
        503,
        "Query pairing status before taking another action.",
      );
    return { key: keyDto(row), token: key.token, pairingId: pair.id };
  }
  async compensateExchange(ownerId: string, pairingId: string, keyId: string) {
    await this.db.batch([
      this.db
        .prepare(
          "UPDATE agent_api_keys SET revoked_at = ? WHERE id = ? AND owner_id = ?",
        )
        .bind(this.clock(), keyId, ownerId),
      this.db
        .prepare(
          "UPDATE agent_pairings SET state = 'failed' WHERE id = ? AND owner_id = ? AND key_id = ?",
        )
        .bind(pairingId, ownerId, keyId),
    ]);
  }
}
