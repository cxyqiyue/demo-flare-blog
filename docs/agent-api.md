# HTTP Agent API v1

Use `/api/v1/spec` to discover the versioned OpenAPI contract, then authenticate and read `/api/v1/capabilities`. The existing MCP transport and browser Server Functions remain available. The HTTP contract accepts explicit fields only; ORM objects and internal configuration are never accepted as request DTOs.

## Connect an agent

Open **Admin → Agent connections** in a signed-in administrator browser. Choose a name, the smallest useful scopes, and a lifetime of 1–90 days (30 by default). Read-only scopes are selected initially. Each owner may have at most ten active, unexpired keys. Copy the new key once into your agent's secure credential store; closing or reloading the page destroys the displayed copy. The database stores only a SHA-256 digest, a lookup id/display prefix, owner, name, scopes, expiry, revocation, last-use and non-secret request metadata.

Send `Authorization: Bearer <your-agent-key>` on API requests. Never place keys in URLs, prompts, source files, analytics, application logs, or screenshots. Do not use browser localStorage for secrets. The connection page retains only a non-secret pending request id in sessionStorage so that an interrupted browser request can be reconciled after reload.

Scopes are intersected with the owner's **current** administrator role, active ban and object ownership on every authenticated request. Ordinary administrators manage their own Posts and Moments. A key never grants a role or access that its owner currently lacks. Comment moderation, global tag mutations and media deletion require a current super administrator as well as the write scope. A supplied bearer header is authoritative: adding an administrator cookie never broadens a key. Expired/revoked keys, deleted owners, downgraded users and currently banned owners are rejected.

Creating keys and pairing codes requires a real same-origin browser session. A key cannot mint another key, initiate a pairing, exchange a pairing or manage connections, even if a browser cookie accompanies it. Signed-in users who lose their administrator role can still list and revoke their own connections and cancel pending pairings. Banned/invalid sessions are rejected.

## Pair instead of copying a key

In the connection page choose **Create pairing code**. Give the 160-bit readable code to the intended agent within ten minutes. The server stores its digest only. The browser can cancel or regenerate it; regeneration cancels the owner's earlier pending code. Only one pending/claiming pairing is allowed per owner.

The agent generates a UUID `requestId` for this intent and sends JSON to `POST /api/v1/pairing/exchange`:

```json
{"code":"<one-time-pairing-code>","requestId":"<new-UUID>"}
```

Send this exchange without an Authorization header. A D1 atomic batch claims the code, checks the live owner and key limit, inserts exactly one key and records a secret-free result. Concurrent claims have one winner. Issuance rechecks the live actor; a newly issued key is revoked if that check fails before delivery. The successful response contains the token exactly once. A second exchange never retrieves it.

**An HTTP timeout is an unknown receipt, not evidence that a write failed.** After an interrupted exchange, query `POST /api/v1/pairing/status` with the same code and requestId. It returns pending/expired/cancelled/issued/failed and whether the claim belongs to this request, never a token. If issued but its response was lost, the owner must revoke that key and deliberately create a new pairing. Do not loop exchange or silently issue a replacement. A pending/not-found status while the original request may still be running is not permission to reissue. Codes are submitted in JSON, never URL paths or query strings.

Browser creation also requires a UUID requestId. Query `GET /api/v1/connections/receipts/{requestId}` after an unknown outcome; it returns metadata only. Reusing a processed request id returns `409 RECEIPT_EXISTS`. Reconcile the listed connections before starting a new intent. The UI blocks automatic resubmission and provides a receipt check. If a request remains unknown/not-found, deliberately use **Cancel unresolved request** (`POST /connections/receipts/{requestId}/cancel`) before creating a replacement. This records a durable cancellation tombstone, blocks delayed creation for that intent, cancels any pairing and revokes an already-issued key, including a completed exchange. The cancellation is idempotent and available to the original owner after demotion; retry the receipt check if the cancellation response itself is lost.

## Read, reconcile, save

1. Read the exact Post or Moment to obtain its current `saveToken` and content.
2. Prepare a patch from that state. Send the saveToken at the top level of the request. Post patch fields are inside `data`; Moment replacement fields are top-level.
3. If the server returns `409 POST_SAVE_CONFLICT`, `MOMENT_SAVE_CONFLICT` or another state-change conflict, read again, compare, and reconcile. Never replace the token and resend an old full draft blindly.
4. After a timeout or transport failure on any write, read the object/list/revisions/status before deciding whether another write is needed. Request ids on credential creation prevent duplicate issuance; content creation is not generally idempotent.

For example, `PATCH /api/v1/posts/{id}` accepts:

```json
{"saveToken":"<token-from-last-read>","data":{"title":"A revised title","contentMarkdown":"# Heading\n\nActual Markdown text."}}
```

Post update/delete, publication actions, revision restore and taxonomy assignment require saveToken. Moment update/delete require saveToken. Missing tokens and unknown fields fail validation before service execution. Successful manager reads/writes include a fresh token. Old browser/MCP callers retain their compatible optional token inputs and server-side concurrency guards.

**Saving a Post is different from publishing it.** Saving edits stages the current editor state. The last published snapshot is retained until the explicit action. Use `POST /posts/{id}/actions` with `{saveToken,action:"publish"}` to publish, `"sync"` to refresh the published state through the existing processing workflow, and `"unpublish"` to take it offline. Scheduled dates remain subject to existing publication behavior. Read the Post again after workflow or network errors before retrying. Creating/updating a Moment uses the application's existing immediate Moment publication semantics and notifications.

## Available operations

- Posts: bounded list/search/detail; create staged Post; patch/delete; publish/unpublish/sync; list/read/restore revisions. Reads and revision access preserve owner filtering.
- Taxonomy: list tags/categories; super-administrator tag create/update/delete; assign tags/category to a Post with its current saveToken and both `taxonomy:write` and `posts:write`. Existing tag-assignment role restrictions continue to apply. Category mutations are not exposed because the current application has no standalone service boundary for them.
- Moments: bounded owner-scoped management list/detail, create/update/delete through existing services. Moment updates replace content/images; include all images you intend to keep. Images accept HTTP(S) URLs without credentials, or canonical `/images/` media paths. Other schemes, protocol-relative paths, traversal, backslashes, encoded separators, nested encoding and private export/import paths are rejected.
- Comments: bounded owner-scoped management list; create a plain-text comment/reply on exactly one Post or Moment using existing target gates and moderation workflows; own-comment soft deletion; super-administrator status moderation. Status is server controlled during creation. Private identity/email/ban/moderation internals are not returned.
- Media: readable media list (cursor is returned as `nextCursor`; supply it as the next `offset`), image upload, super-administrator deletion through existing reference protection. Upload is multipart with exactly one `image` and an optional `folder`; accepted images are JPEG/PNG/WebP/GIF up to 10 MiB. Provider credentials and origin URLs are never in DTOs. Returned access URLs remain subject to live privacy checks; a key may need to use the application's protected media mechanisms rather than assume that a URL grants public access.
- Analytics: current actor's existing traffic and content counts. Global user activities, user identities and global media totals are omitted.
- Global configuration and users: **capability false**, with no HTTP mutation endpoints. Do not infer permission from a scope name or unsupported path. Existing MCP behavior is unchanged.

## Markdown fidelity and privacy

`contentMarkdown` is passed to the existing Markdown parser without replacing literal `\\n`, `\\t`, backslashes, paths or code-fence contents. Send real JSON newlines for line breaks. Do not copy the MCP compatibility convention of unescaping literal newline text. Markdown is converted into the editor representation: supported structures are preserved, while arbitrary editor extensions may not round-trip as byte-identical Markdown. Read back after a conversion when exact source fidelity matters; preserve local source and reconcile unsupported rich content before saving.

HTTP DTOs are explicit whitelists. Post passwords/hashes/ciphertext, public snapshot internals, provider credentials, OAuth data, user emails/ban metadata and pairing/key digests are excluded. Do not paste private Post content into external prompts, logs or unrelated analytics. Access checks still apply when a Post becomes private, is transferred, or an administrator's role changes.

All Agent API responses, discovery, validation failures, receipt/status responses and authentication errors use `Cache-Control: private, no-store` with shared-cache no-store headers. Existing RateLimiter Durable Objects limit IP, owner, key and operation. `429 RATE_LIMITED` includes `Retry-After` in seconds. Wait before retrying, and apply the unknown-receipt rule to writes whose outcome is not known.

Errors have `{ok:false,error:{code,message,details?}}`; success has `{ok:true,data}`. Validation details contain field paths/codes only, never submitted values. Unexpected service/DB messages are not returned. A 404 may intentionally conceal an object outside your current ownership.

## Verification

Node 24.22.3 verification: `node node_modules/vitest/vitest.mjs run --config vitest.node.config.ts src/features/agent-api/ --maxWorkers=1` passes **3 files / 57 tests** (16 HTTP/auth/content cases, 13 SQLite issuance/recovery cases, 28 contract/image/DTO/OpenAPI cases). Scoped Biome checks pass for the 19 API, connection-page, schema and mount source files.

Node tests cover contracts, DTO exclusions, literal Markdown escapes, cryptographic material, key limits/expiry/revocation/receipt handling and pairing concurrency, cancellation, live actor checks and compensation using local SQLite. The Linux-only `store.integration.test.ts` reuses all 13 store cases against real Worker D1; `route.integration.test.ts` adds 4 real D1/Hono/authentication/compensation cases. These 17 Worker cases are source-ready and have **not** been executed on Windows. Run them with the existing Worker Vitest configuration on Linux only; do not run Wrangler/Miniflare/workerd on Windows.
