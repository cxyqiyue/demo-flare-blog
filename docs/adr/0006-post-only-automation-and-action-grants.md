# ADR 0006: Post-only automation, exclusive transports and exact action grants

- Status: Accepted
- Supersedes: the automation coexistence, broad HTTP/MCP capability and optional MCP Save Token portions of [ADR 0005](0005-optimistic-writes-and-agent-connections.md)

## Context

Local agents need the full Post editor workflow without receiving access to unrelated blog management. A broad super-administrator bearer key would permit rapid damage to existing Posts even with ordinary per-minute request limits. Reusing the browser's role alone also fails to express that a human approved one Post operation rather than an entire unattended editing session.

## Decision

### One active mode and a live super-administrator

Persist one automation policy with mode `off`, `api`, `mcp` or `skill` and an integer generation. Every browser selection uses compare-and-swap and advances the generation. Keys and pairings receive immutable mode/generation bindings. All automation entry points recheck current policy, key expiry/revocation, live user/ban state and the configured super-administrator identity. Selecting another mode, turning automation off or selecting the same mode again invalidates old bindings; returning to the old mode does not reactivate them. Missing migrations or policy rows fail closed.

API and Skill use `/api/v1` with their own mode binding. MCP uses `/mcp` with an MCP-bound key. The MCP registry becomes an explicit Post-tool allowlist; legacy broad tools/prompts and OAuth tokens cannot enter that registry. Skill installation points to `https://github.com/cxyqiyue/demo-flare-blog` and conveys instructions, not additional authority.

### Shared Post services and explicit contracts

Both machine transports invoke the same Post adapters, required Save Tokens and application services. Allowed scopes are only `posts:read`, `posts:write`, `taxonomy:read` and `media:write`. The full editor field allowlist includes rich JSON or Markdown, author/writing-skill IDs and safe password metadata. DTOs omit plaintext passwords and all infrastructure/user/credential secrets. Server-owned publication/cache state cannot be patched. Creation begins as a draft; publication/unpublication/synchronization remain explicit actions. Pin changes are isolated patches so `pin` approval cannot carry content edits.

Version list/read/manual-backup/restore/single-delete and slug/summary/article helpers reuse existing service boundaries. Helpers return generated values without saving or exposing configuration. Existing taxonomy can be assigned, but global taxonomy mutations are absent. Upload accepts a single bounded image only in a Post-bound folder, with Post authorization; general media listing/deletion is absent. Unsubmitted generated text is discarded locally; no pretend server discard capability is added.

### Provenance for new drafts

Record server-side Post provenance for the creating owner/key/mode/generation only after creating a draft that is provably never published. Free draft editing is restricted to that provenance and current Save Token. Historical or public state, a different connection/generation, or a publication attempt removes the exemption. Publication/synchronization seal provenance before invoking downstream work; failure never unseals it. Deletion always requires human authorization, including deletion of the connection's own draft.

Creation spans allocation, provenance registration and initial content update. It is not idempotent or a distributed transaction. A registration failure may leave an ordinary protected draft. Clients inspect list/current state after unknown outcomes rather than allocating replacements automatically.

### One browser approval for one exact action

Only the current super-administrator's same-origin browser may issue action grants. Automation bearer headers are rejected on control-plane routes. A grant binds owner, key, mode/generation, Post, current Save Token and one of `update`, `delete`, `publish`, `unpublish`, `sync`, `restore`, `pin`, `backup`, `revision-delete` or `upload`. Restore/revision-delete require a bound revision ID; other actions reject one. Grants expire after 600000 ms and are consumed with an atomic conditional update that checks all bound state. They cannot be reused concurrently or for another action/resource.

Grant consumption precedes the shared service write. A subsequent service conflict/failure/timeout leaves the grant consumed. Service Save Token compare-and-swap still prevents races with newer editorial state. A key/mode revocation after request admission does not cancel an operation already admitted; all later requests fail current-policy checks. This deliberate boundary avoids duplicating every service transaction while preserving exact-state authorization and fail-closed retries.

There are no batch writes, wildcard grants, automatic approvals or revision-history purge. A shared owner-wide budget permits at most twelve write requests per minute across transports/actions/key rotation, in addition to existing IP/key/operation limits. Rate limits throttle abuse; exact grants bound destructive authority.

### Preserve safe issuance recovery

Keep digest-only, once-returned key material, ten-minute high-entropy pairing codes, issuance UUIDs, atomic claim/issuance and durable cancellation tombstones. Bind issued material to the current mode/generation before delivery and compensate with revocation on failure. Receipt/status endpoints never recover lost secrets. Browser owners retain connection read/revoke/receipt/cancel recovery after demotion; new credentials, policy changes and Post approvals require the live super-administrator.

## Consequences

- Existing broad HTTP scopes/routes and old MCP/OAuth capabilities are intentionally unavailable to Post automation. Reissue credentials after choosing a mode.
- Human browser editing retains its normal service contract; automation Save Tokens are mandatory independently of legacy browser optional inputs.
- Manual revisions use the existing snapshot field set and guarded revision/media-reference transaction. They are not whole-database or full access-policy backups.
- Approval consumption and publication can complete before later service failures. Clients must read current state and deliberately obtain a fresh approval when required.
- The additive policy/binding/provenance/approval migration must precede the new runtime. Missing state blocks automation. Old binaries that ignore these authorization rules must not be redeployed with live automation credentials; disable automation/revoke credentials before an intentional rollback.
- Documentation and contract tests must distinguish browser controls from bearer capabilities and must not claim Node tests prove real Worker/D1 execution or production deployment.
