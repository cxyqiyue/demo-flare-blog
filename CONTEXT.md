# Flare Stack Blog

Flare Stack Blog is a Cloudflare Workers-native blog CMS for publishing posts, managing site content, and exposing browser, MCP, and versioned HTTP Agent capabilities around that content.

## Language

**Post**:
A piece of blog content that can be drafted, published, classified, tagged, versioned, indexed for search, and rendered on the public site.
_Avoid_: Article

**Draft Post**:
A **Post** whose status is draft and which does not appear on public reading surfaces. An already published Post can also have newer editable changes without replacing its last publication.
_Avoid_: Unpublished article

**Published Post**:
A **Post** whose publication is eligible for public listing, detail rendering, search indexing, and public cache updates, subject to current access checks and scheduled publication rules.
_Avoid_: Live article

**Public Content Snapshot**:
The accepted publication of a **Post**, including body, title, summary, public slug, reading time, publication/update timestamps, and the published **Category** and **Tag** identities and names. It remains separate from subsequent editable changes. Access-control fields and current author identity are not frozen into it.
_Avoid_: Cached content, a body-only snapshot

**Save Token**:
An opaque concurrency token for the editable state of a **Post** or **Moment**. Writers compare it with the current token and rotate it on editorial changes. It is independent of the **Publication Generation**.
_Avoid_: Timestamp, publication version

**Publication Generation**:
A counter that fences publication/status workflows so an older asynchronous result cannot replace a newer publication. It does not replace the **Save Token** for editing conflicts.
_Avoid_: Save version

**Post Revision**:
A saved snapshot of a **Post** used to inspect or restore previous editing or publishing state. Revision restore is itself a guarded write.
_Avoid_: Version, history item, backup

**Tag**:
A reusable non-hierarchical label; a **Post** can have multiple Tags independently of its Category.
_Avoid_: Category

**Category**:
A separate classification with its own identity and name. A **Post** can have at most one editable Category, and its published Category is preserved separately.
_Avoid_: Tag

**Moment**:
A short-form content item with its own author, rich text, images/video, comments, and **Save Token**. Its existing immediate publication behavior is distinct from Post draft/publication workflows.
_Avoid_: Post, draft Post

**Comment**:
A user-authored response attached to a **Post** or **Moment**.
_Avoid_: Message

**Comment Thread**:
A root **Comment** plus its direct replies under one **Post** or **Moment**.
_Avoid_: Nested comment tree

**Reply**:
A **Comment** that belongs to a **Comment Thread** and may target either the root comment or another reply for display context.
_Avoid_: Nested reply

**Verifying Comment**:
A **Comment** awaiting automated moderation.
_Avoid_: Pending comment

**Pending Comment**:
A **Comment** awaiting admin review after automated moderation could not publish it automatically.
_Avoid_: Verifying comment

**Media**:
An uploaded file tracked by the CMS for reuse in content and configuration. Managed identity includes its provider and canonical object key; a matching path on another provider is not the same item.
_Avoid_: Asset

**Media Deletion Reservation**:
A durable deletion/cleanup record that prevents new references to its managed Media identity before remote I/O starts. It preserves the target/provider identity and captured remote version for retries; it is not a distributed transaction with the storage provider.
_Avoid_: Unused flag, remote deletion lock

**Friend Link**:
A submitted or admin-created external site listing that can be approved for display on the public friend-links page.
_Avoid_: Blogroll, partner link, link exchange

**System Config**:
CMS-wide operational settings such as email, notification, and site configuration. Browser settings reads are redacted; internal services retain access to the stored configuration.
_Avoid_: Settings

**Config Section Revision**:
A per-section concurrency counter used by the revisioned settings contract. Same-section stale writes conflict; independent sections merge through the internal singleton compare-and-swap.
_Avoid_: Global config version

**Site Config**:
Public-facing site identity and theme personalization used by the rendered blog.
_Avoid_: System settings

**Theme Contract**:
The boundary that lets build-selected themes replace presentation without taking ownership of routing, data loading, authorization, or content-management logic.
_Avoid_: Skin, template, CSS theme

**MCP Server**:
The `/mcp` Post editor tool interface authenticated with a current super-administrator's mode-bound Agent API Key. It is active only in MCP mode and shares Post adapters and action authorization with the HTTP transports.
_Avoid_: General blog management API, OAuth access grant

**HTTP Agent API**:
The versioned `/api/v1` Post editor interface with explicit contracts, discovery, scoped keys, live super-administrator and mode checks, and required Save Tokens. API and Skill modes share this transport but have distinct credential bindings.
_Avoid_: MCP Server, unrestricted database API

**Automation Policy**:
The persisted choice of Off, API, MCP or Skill and its compare-and-swap generation. One mode is active at a time; every new selection invalidates older credential, pairing, draft and approval bindings.
_Avoid_: Client-declared mode, reusable enable flag

**Post Action Approval**:
A one-use browser grant bound to one owner, key, mode/generation, Post, Save Token, action and exact revision when applicable. It expires after ten minutes and is consumed before the shared service mutation; failure never recycles it.
_Avoid_: Blanket write permission, Save Token

**Agent API Key**:
An expiring, revocable bearer credential owned by a User. Post-only scopes intersect the owner's current super-administrator identity, active-ban state, immutable mode/generation binding and exact Post action authorization. Only a digest and non-secret metadata are persisted.
_Avoid_: Admin session, OAuth token

**Agent Pairing**:
A short-lived, single-use code created by the current super-administrator browser to issue one mode-bound Agent API Key. Receipt/status recovery never returns the key again.
_Avoid_: Login code, reusable credential

**Import/Export Task**:
An asynchronous workflow that moves **Posts** and related content into or out of the CMS while reporting progress. Native archives preserve editable and public states independently; portable content is not a database/credential backup.
_Avoid_: Backup job, migration

**Notification Event**:
A comment or friend-link domain event that is delivered through configured email and webhook channels.
_Avoid_: Alert, message

**User**:
A signed-in person who can interact with the blog through comments, profile, and submissions.
_Avoid_: Account

**Admin**:
A **User** with content-management permissions subject to the current role, ownership, and operation-specific restrictions. Some global operations require a super administrator.
_Avoid_: Owner

**Search Index**:
The public search read model built from eligible **Published Posts** using their public projection, with current-state access rechecks.
_Avoid_: Orama index

**Public Cache**:
The cached public read surface for published content and public lists. A cache hit does not authorize access or reveal newer editable content.
_Avoid_: KV cache, CDN cache, sync hash

**Scheduled Publish**:
A future-dated publication of a **Post** that becomes public through a workflow at its planned publish time.
_Avoid_: Future post

**AI Moderation**:
Automated review that decides whether a non-admin **Comment** can be published or must become a **Pending Comment**.
_Avoid_: AI review

**Traffic Metrics**:
Public-site viewing data used for dashboard traffic charts, view counts, top pages, and popular posts.
_Avoid_: Analytics, Pageview

**OAuth Client**:
An external application authorized to access Flare Stack Blog capabilities through the OAuth provider.
_Avoid_: App integration

**OAuth Scope**:
A permission string of the retained OAuth provider contract. Legacy OAuth grants do not authorize the Post-only MCP registry; current Post automation uses mode-bound Agent API Keys and exact Post action rules.
_Avoid_: Role, Post Action Approval

**Webhook Endpoint**:
A configured external URL that receives selected admin **Notification Events**.
_Avoid_: Webhook, callback URL

## Relationships

- A **Post** can have zero or more **Tags**, at most one editable **Category**, and zero or more **Post Revisions**.
- A **Published Post** keeps a **Public Content Snapshot** independently from editable changes. Saving draft B after publishing A leaves public metadata/body/taxonomy/URL at A until another publication action.
- A **Draft Post** does not appear in public listing, detail, or search surfaces. Current visibility/password/author and publication gates still apply to a Published Post.
- **Save Tokens** protect Post/Moment editorial writes; **Publication Generations** independently fence Post publication work. Browser Server Function token inputs retain compatibility; all supported HTTP/Skill/MCP Post mutations require explicit tokens.
- A **Post Revision** belongs to exactly one **Post**. Restore, taxonomy changes, revision backups, and associated Media pins share the source write's transaction guards.
- A **Post** or **Moment** can have zero or more **Comment Threads**; a **Reply** belongs to exactly one Thread.
- A non-admin **Comment** starts as a **Verifying Comment**. A **Pending Comment** requires admin review before becoming publicly visible.
- Managed **Media** references include editable/public Posts, Post Revisions, Moments, configuration slots, avatars, and About content. Referenced Media cannot be deleted; historical references are not silently discarded.
- A **Media Deletion Reservation** and same-batch reference validation order content saves against deletion. Remote cleanup remains provider-specific and retryable.
- Only an approved **Friend Link** appears on the public friend-links page.
- **System Config** contains **Site Config**. Revisioned settings use section revisions and explicit secret keep/replace/clear actions; stored secrets are not returned to browser forms.
- A **Theme Contract** consumes prepared public data and Site Config. The default, fuwari, and flare themes share the domain boundary.
- The **MCP Server** and **HTTP Agent API** share Post adapters and existing Post privacy, publication, revision and Media rules. They expose the Post editor only, not other blog administration.
- An **Automation Policy** enables one of API, MCP or Skill at a time. Current generation bindings prevent an old key, pairing, draft exemption or approval from reviving after a mode selection changes.
- An **Agent API Key** intersects Post-only scopes with live super-administrator identity, active-ban state, expiry/revocation and the current mode/generation. Browser cookies never elevate a bearer credential.
- A connection's newly created, never-published **Draft Post** can be edited under its recorded provenance. Publication attempts seal that exemption; historical Posts and all deletions require an exact one-use **Post Action Approval**. Twelve owner-wide write requests per minute apply across transports/actions/key rotation.
- **Agent Pairing**, key creation, policy changes and action approval require the current super-administrator browser. A key cannot create another key, initiate/manage a pairing, change policy or approve its own writes; owners retain connection recovery/revocation after demotion through a valid browser session.
- An **Import/Export Task** can preserve editable Post content, public snapshots, taxonomy, comments, and related Media according to the archive format. Legacy publication provenance is explicit rather than guessed.
- A **Notification Event** is delivered according to current System Config and content/recipient eligibility checks.
- An **Admin** can manage authorized Posts, Moments, Comments, Tags, Categories, Media, System Config, and Friend Links; each entry point retains its specific restrictions.
- A **User** can create Comments and submit Friend Links.
- The **Search Index** includes eligible Published Posts and excludes Draft Posts. Publishing, unpublishing, deleting, or changing public taxonomy can update the Public Cache.
- A **Scheduled Publish** becomes public only under its planned time and current publication generation.
- **AI Moderation** processes Verifying Comments; **Traffic Metrics** can rank eligible Published Posts as popular posts.
- An **OAuth Client** retains its provider contract and OAuth Scopes; those grants do not enter the Post-only **MCP Server**.
- A **Webhook Endpoint** receives selected admin Notification Events.

## Example dialogue

> **Dev:** "Does saving a new title, body, slug, or taxonomy replace the live Post?"
> **Domain expert:** "Those changes remain editable state. The public site keeps publication A until an explicit publication replaces it, while current access gates still apply."

## Flagged ambiguities

- "Article" may appear in Chinese product discussion as "文章", but glossary, issues, and implementation planning should use **Post**.
- **Tag** and **Category** both exist. Tags are many-to-many labels; Category is a separate at-most-one assignment. Their editable and published projections must not be conflated.
- "Draft" can mean a Post with draft status or unpublished edits to a Published Post; specify which when discussing visibility.
- **Save Token** and **Publication Generation** protect different races; neither is an authorization credential.
- **Pending Comment** and **Verifying Comment** are distinct review states.
- "Asset" can refer to theme or static resources; use **Media** for uploaded files managed by the CMS.
- **MCP Server**, **HTTP Agent API** and Skill share a mandatory Post automation contract. Browser Server Functions remain a separate human-editing transport with their existing compatibility behavior.

## Architecture decisions

- [Public/editable content separation and migration provenance](docs/adr/0002-separate-public-content-snapshots.md)
- [Theme presentation boundary](docs/adr/0003-theme-contract-for-public-presentation.md)
- [Optimistic writes, redacted settings, Media reservations, and Agent connections](docs/adr/0005-optimistic-writes-and-agent-connections.md)
- [Post-only automation, exclusive modes, and exact action approvals](docs/adr/0006-post-only-automation-and-action-grants.md)
