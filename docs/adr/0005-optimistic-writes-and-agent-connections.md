# Use optimistic writes and bounded Agent connections

Post/Moment editing, settings, Media cleanup, and external Agent access share application services but have different concurrency and authorization contracts. This decision defines those boundaries while retaining existing MCP and Server Function callers.

## Editorial Save Tokens and publication generations

Each Post and Moment has its own opaque `saveToken`. An editorial mutation compares the token and current owner in SQL and rotates the token when accepted. Post writes also retain the independent `publicationGeneration` guard. That generation fences publish/status work; it is not an editor version. Tags/category assignment, restore/discard, associated revision backups, Media reference updates, and the source mutation must use the same guarded D1 batch. Stale tokens are rejected even when the submitted action would otherwise be a no-op.

Pinning, analytics, and render-cache/derived-public maintenance do not rotate an editorial token merely to record presentation or derived state. A delayed public update still checks its publication generation and expected source state. Publishing A then saving B preserves A's complete public projection until another publication action; [ADR 0002](0002-separate-public-content-snapshots.md) defines that projection and legacy provenance.

Revision insertion binds the same application clock used by the automatic-revision interval check, at the schema's existing second precision. Trailing automatic snapshots recheck the quiet window after a save-token conflict as well as after a rate-limit wait; each attempt uses distinct durable step names. Author/generation/token guards, the two-minute interval, and the revision retention cap remain in force.

Public search derives taxonomy only from the publication snapshot. A legacy null snapshot does not authorize indexing editable Tags or body text. The serialized search index uses a whole-index format marker under the existing storage keys: old raw JSON/gzip remains loadable, but search rebuilds it from authoritative public rows before computing hits. Updating one document cannot attest the rest of a legacy index. Current hits still pass live publication/access checks and public-tag equality; hiding a draft tag in the response would not undo a match that already disclosed its membership.

New HTTP Post update/delete/publication/restore/taxonomy actions and Moment update/delete require the token from a management read. Validation rejects a missing token before service execution. A conflict maps to HTTP 409, including `POST_SAVE_CONFLICT` and `MOMENT_SAVE_CONFLICT`. Clients keep their local draft, read current state, compare, and reconcile. Replacing a token and blindly resending an old draft defeats this contract.

Existing MCP tool names and normal results, and existing Server Function shapes, remain available with optional token inputs. When no token is supplied, services capture the current token at execution start and still guard against an intervening write/owner change. This compatibility path cannot detect an edit that committed between a legacy client's earlier read and its new request. Supplied stale tokens are always rejected. Updated browser flows send tokens and preserve local edits on conflict.

A timeout is an unknown outcome. Read the resource, revisions, task/status, or credential receipt before deciding whether to write again. Content creation is not generally idempotent. Save Tokens are concurrency checks, not authorization credentials.

## Revisioned, redacted settings

The browser settings DTO contains redacted configuration, `configuredSecrets`, and `sectionRevisions`. Internal services retain raw stored configuration; even the legacy browser getter returns a redacted configuration shape. Ordinary administrator overview DTOs remain credential-free and narrower than super-administrator settings.

The revisioned section writer requires `expectedRevision`; a stale revision raises `CONFIG_SECTION_CONFLICT` and the dedicated Server Function responds with HTTP 409. A successfully acknowledged strict save advances that section even when its submitted value is unchanged. Independent sections merge against the latest stored configuration through the existing singleton version compare-and-swap, with at most eight attempts. A coupled email/notification save checks and advances both section revisions. Media references and the configuration source write share the internal CAS guards.

Browser forms keep their acknowledged revision for a dirty section. Background refetch is not permission to rebase a pending local draft. A successful response acknowledges the submitted state without erasing edits typed while the request was pending. Explicit reload/reconciliation accepts the new revision.

Stored secret bytes do not return to form inputs. The strict writer uses enumerated secret slots and explicit actions:

- `keep` retains the stored value for the same connection identity; an omitted action also follows keep semantics. A blank redacted input does not clear a value.
- `replace` supplies a nonblank new value in the secret action, separately from redacted configuration.
- `clear` explicitly removes the stored value. Clearing a field in the UI is not inferred from an empty masked input.

Provider-array slots resolve by stable provider ID and type, never array index. Connection identity also includes relevant endpoint/account/repository fields. Reordering retains the right value; changing the connection cannot silently inherit its previous credential. Webhook URLs are secret slots, and signing secrets bind to the resolved endpoint identity. Duplicate provider IDs, invalid/duplicate slot actions, implicit strict replacements, and identity-changing keep requests are rejected. Saved-credential connection tests check the acknowledged section revision and the same identity before resolving hidden values.

Legacy full-config and section writers remain callable without a client revision. They retain the internal global CAS and legacy nonblank replacement behavior; blank legacy secret fields preserve stored values, and provider identity checks still apply. They do not provide stale-form detection or the new explicit-clear contract. New callers use the revisioned writer. HTTP Agent v1 does not expose global configuration or user mutations; any future external configuration contract must require section revisions and explicit secret actions rather than copying a legacy input.

CDN purge generation is committed with configuration. Purge failure leaves retryable pending work; it does not undo a saved section. A response failure therefore requires reading current settings/revisions before retrying.

## Media reference guards and remote boundaries

Managed Media identity includes provider plus canonical key, with provider-aware aliases, direct URLs, and message identity where relevant. Reference collection covers editable/public Posts (including metadata), Post Revisions, Moments, System Config slots, avatars, About content, and active native-import reservations. Identical path text on different providers must not collapse into one object. Unknown or legacy aliases are treated conservatively rather than assumed unused.

`buildMediaReferenceWrite` prepares reference rows and source markers before the source mutation, in its same D1 batch, under the same source CAS plus deletion-tombstone guards. Raw D1 native import compiles the same helper statements into the import transaction. A stale writer cannot add/remove pins independently, and a writer cannot introduce a reference once deletion owns that identity. Avatar callbacks cannot join Better Auth's transaction, so a conservative avatar-proposal pin is committed first; this can retain unused Media rather than risk a broken avatar.

Deletion first refreshes legacy/source references under a source-epoch CAS, then atomically reserves a still-unreferenced identity with the expected source-row/provider data. The durable ledger precedes remote I/O and remains a tombstone for new references. Revision-only references continue to block deletion; deleting Media does not implicitly remove historical revisions. Retries preserve the original target, provider identity, and captured remote version, and report pending/blocked failures rather than probing a newer object as a new deletion target.

Moves retain copy → D1 path compare-and-swap → cleanup ordering. Failed path CAS or unproven remote ownership/version retains remote data rather than deleting the source or an unproven copy. This ordering coordinates application writers; D1 and remote providers do not share an atomic transaction.

The media-library cleanup service has narrower remote guarantees than the database:

- S3 and WebDAV cleanup use a captured strong ETag with conditional deletion; Hugging Face cleanup uses the captured repository revision/parent commit. Provider errors or mismatches retain the ledger for reconciliation/retry.
- Native Workers R2 exposes object versions for a pre-delete check but no conditional DELETE. That check blocks retargeted retries; it cannot exclude an external same-key overwrite between the check and deletion.
- Telegram and Discord deletion APIs do not offer immutable object-version CAS. Cleanup pins the configured remote identity and a uniquely registered canonical message/attachment target; ambiguous/shared handles are blocked. External message changes remain outside D1's transaction.
- Missing/weak versions or changed provider identity do not become unconditional versioned-object deletes. Application reservations do not make arbitrary out-of-band storage writes safe.

A complete staged-upload commit/cancel protocol and atomic same-key replacement are not introduced by these reservations.

Folder cleanup re-lists every page for the same provider, configuration, and prefix after guarded child deletion. A failed recheck or remaining/new child reports an incomplete folder while retaining the successful child results; newly discovered children are not deleted by that operation. WebDAV file enumeration alone cannot prove a collection is gone, so completion additionally requires a read-only HEAD 404. Existing or unproven collections remain rather than using recursive collection DELETE, which could remove a concurrent upload.

## HTTP Agent keys, scopes, and pairing

`/api/v1` uses Hono/Zod allowlisted inputs and explicit DTOs while reusing application services. `/spec` discovers the contract and authenticated `/capabilities` reports the current principal's supported operations. HTTP API version 1 is independent of the Demo release, source commit, and schema version. Existing MCP/OAuth stays available with its transport-specific scopes and compatibility behavior.

Key capabilities use `posts`, `moments`, `taxonomy`, `comments`, and `media` read/write scopes plus `analytics:read`. Defaults are read-only. Authority is the intersection of granted scope, the owner's current role/active-ban state, and object permission. Ordinary administrators stay within their content ownership; super-administrator-only mutations remain restricted even with the matching scope. Bearer callers always carry an actor/principal and never receive a trusted-internal bypass. A supplied Authorization header is authoritative: a cookie cannot repair an invalid bearer key or broaden a valid one.

Current v1 supports Tag mutations and assignment of existing Tags/Category to a Post; Category CRUD, global settings, and user mutations are not exposed. Taxonomy assignment additionally requires `posts:write`, and existing role restrictions still apply. Live private/password/ownership gates, comment moderation states, and protected Media access are application rules, independent of transport.

Keys use Web Crypto randomness and SHA-256 digests. The database stores lookup ID/prefix, owner, name, scopes, expiry, revocation, last-use, and non-secret request metadata; the new token is returned only once. Lifetime is 1–90 days, default 30, with at most ten active unexpired keys per owner. Every authenticated request checks expiry/revocation and the live owner. Current demotion, active ban, or deletion makes the key unusable.

Only a real same-origin browser session can create a key or pairing. Connection management rejects bearer headers even when a cookie is also present. A valid signed-in former administrator can still list/revoke their own keys and cancel their own pending requests; new issuance requires live administrator eligibility. These owner-scoped recovery actions do not restore content-management access.

Pairing codes have 160 random bits, a ten-minute lifetime, digest-only storage, and one pending/claiming pairing per owner. Regeneration cancels earlier pending/claiming codes. Anonymous exchange requires the code and a UUID request ID in JSON, without an Authorization header, and is IP-rate-limited. A D1 batch claims the code, rechecks live owner eligibility/key limits, issues at most one key, and records the outcome. A post-issuance live-actor recheck revokes/marks failed if permission changed before delivery.

Browser issuance also uses a UUID request ID. Recovery endpoints return metadata only; they cannot reproduce a lost token or pairing code. On an unknown receipt, inspect the same request's status rather than issue again. The owner can durably cancel an unresolved request: a cancellation tombstone suppresses delayed issuance and compensates any already-issued key/pairing. An issued key whose once-only response was lost must be deliberately revoked before a replacement intent.

All Agent API responses, errors, discovery, and receipt/status reads are private/no-store, including shared-cache headers. Existing rate-limit buckets constrain IP, user, key, and operation; HTTP 429 includes `Retry-After`. DTOs and error details exclude credentials, password hashes/ciphertext, private identity/moderation internals, and raw storage configuration. Request secrets and raw database errors are not logged or echoed. [HTTP Agent guidance](../agent-api.md) documents client recovery and Markdown handling.

## Migration and rollback boundary

The schema upgrade is additive, with conservative backfill, retained old fields, new connection/ledger tables, and nullable/defaulted columns. This supports controlled migration and new-code compatibility with old callers; it is not a guarantee that an old application binary remains a safe writer.

After migration, older code may expose editable metadata as public, write without Save Tokens/section revisions, or bypass Media reference/tombstone guards. Database triggers can reject some unsafe paths but do not establish full old-binary semantics. Prefer forward repair with the upgraded safety rules. Independently revert UI/presentation changes while retaining compatible services/schema; disable new HTTP entry points or revoke keys if isolating that channel is needed.

Do not simply redeploy the pre-upgrade binary against migrated writable data or drop the new columns/tables. Any deeper rollback needs a rehearsed compatibility/backup-recovery plan that accounts for writes accepted after migration. Retain new snapshot, token, receipt, and ledger data during recovery.

This ADR records implementation and compatibility decisions, not release completion. Exact-SHA Linux CI/build/integration checks, manual browser/real-session interactions, deployment, and anonymous production validation require their own recorded evidence.
