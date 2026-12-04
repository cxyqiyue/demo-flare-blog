# Separate public content snapshots from editable post content

Published Posts keep a complete Public Content Snapshot independently from editable state. Publishing A and then saving draft B must leave the public title, summary, body, URL, reading time, timestamps, Category, and Tags at A. Saving B does not implicitly republish an already published Post.

## Publication boundary

The publication stores title, nullable summary, slug, reading time, publication/update timestamps, accepted body, Category identity/name, and Tag identities/names. The stored `public_snapshot_json` is the publication record; `public_slug` reserves its URL; `public_post_tags` supports published taxonomy queries; `public_content_json` holds the corresponding processed public body. A derived renderer may refresh that body's representation without adopting editable B. Intentional null publication values remain null rather than falling back to newer draft values.

Tag and Category are separate existing concepts. Editable Tags use the Post's current relations; published Tags retain their accepted identities and names. A Post has at most one editable Category, with a separate published Category identity/name. Renaming, deleting, or reassigning editable taxonomy does not silently rewrite an existing publication. A new publication snapshots the new assignments.

Public detail, lists, filters and counts, search, RSS, sitemap, adjacent/related Posts, managed Media access, and content used by publication/notification workflows must resolve the public projection. Search hits and cache hits still undergo current-state eligibility checks. Both draft and public slug namespaces are reserved across Posts, so moving draft B cannot give another Post A's live URL.

The snapshot does not freeze authorization. Status, scheduled visibility, visibility mode, password grants, and current author/actor permissions remain live checks. Public caches, search results, Media routes, and delayed work cannot authorize themselves from an old snapshot. Management reads continue to expose editable state only to authorized callers.

## Guarded transitions

Post and Moment editorial concurrency uses opaque `saveToken` values. Post publication/status work separately uses `publicationGeneration`. The source write compares current owner, generation, and Save Token; taxonomy relations, revision backups, Media reference pins, and the final Post mutation share its D1 batch guards. A stale request cannot mutate relations or create a revision before discovering that the source update lost its race.

Publication captures the accepted editable fields and taxonomy in that transaction and advances the publication generation. Delayed processing checks that generation and its expected source public state before applying derived results. Render-cache and derived-public maintenance do not rotate the editorial token merely for re-rendering. Older work cannot replace a newer publication or adopt an intervening draft. Unpublishing invalidates older publication work; future-dated publication retains the existing scheduling rules.

Legacy MCP and Server Function inputs keep optional Save Tokens. When omitted, the service captures current state for an execution-time compare-and-swap; it cannot detect edits committed before that request began. The HTTP Agent contract requires tokens on supported mutations. See [optimistic write and connection decisions](0005-optimistic-writes-and-agent-connections.md).

## Legacy data and native archives

The additive [content migration](../../migrations/0038_content_snapshots_tokens.sql) generates independent initial Save Tokens, adds public snapshot/slug/taxonomy storage, and reserves both slug namespaces. It uses only existing `public_content_json` as evidence of the legacy public body. Older revision records lack publication-generation proof, so the migration never substitutes editable `content_json` or guesses a historical body from a revision.

Legacy metadata cannot reliably recover the historical title/slug/taxonomy that accompanied that body. The migration preserves the values used by the old public behavior and records `metadata: legacy-current-public-behavior`. Body provenance is `legacy-public-content`, or `unavailable` when no public body exists. Missing public body must not be filled from editable state. These markers describe the evidence available, not a claim that the original publication was reconstructed.

Native archives preserve public A and editable B separately, including taxonomy remapping by name when imported into another database. The v2 schema accepts the new snapshot fields optionally so older v2 archives remain readable. For an older archive, only its existing public body can become public; missing public body restores as draft. Legacy metadata provenance remains explicit. Archive restore rewrites media in both projections and uses fresh local Save Tokens and reservation/checkpoint compare-and-swap guards, rather than trusting serialized source tokens as authority.

## Consequences and rollback

Public reads and publication workflows have a shared projection to maintain; taxonomy, indexing, invalidation, import/export, and Media reference collection must all respect it. Tests must cover publish A, save B, verify every public surface remains A, then republish or unpublish under competing writes and current access changes.

Nullable/default columns and retained legacy fields preserve data readability, but do not make the pre-upgrade binary a safe writer after migration. Older code may read draft metadata as public, ignore Save Tokens, and bypass Media guards. Prefer a forward compatibility fix. Presentation-only changes can be reverted independently while retaining the upgraded services and schema. Do not deploy an old binary against migrated data for continued writes without a rehearsed compatibility/recovery plan, and do not drop the new data through a destructive down migration. The broader rollback boundary is recorded in [ADR 0005](0005-optimistic-writes-and-agent-connections.md).
