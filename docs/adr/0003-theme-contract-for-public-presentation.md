# Use a Theme Contract for public presentation

Public blog pages use a Theme Contract so themes can replace presentation, layouts, and page components while shared routes and application services retain data loading, authorization, and content-management behavior. Themes consume prepared public data and Site Config.

## Build-selected presentation

The Demo retains build-time theme selection and the `@theme` boundary for `default`, `fuwari`, and `flare`; this upgrade does not introduce a runtime theme shell. [Theme components](../../src/features/theme/contract/components.ts), page/layout props, and [theme registration](../../src/features/theme/registry.ts) remain the shared contract. Theme configuration can supply declared data-fetching parameters and route presentation options; it does not grant access to internal data.

The Flare immersive adaptation belongs in its layouts, pages, components, and scoped styles. Identity in the first screen uses existing Site Config and degrades when optional imagery or social links are absent. Reading, archive, search, navigation, Moments, and focused forms retain their established routes and actions. Flare-specific presentation must not leak into default or fuwari.

## Prepared data and behavior

Public Post props contain publication A's projected metadata, body, slug, Category, and Tags after shared services apply current publication and access gates. A theme must not reconstruct a public Post from editable B, load raw configuration, bypass a private/password gate, or derive permission from the presence of an edit link. Tag and Category are both real domain concepts; list filtering/counts use their public projections.

Shared loaders/services and hooks own current viewer checks, ownership, comment moderation, search query/IME behavior, pagination, and mutations. A theme renders supplied controls, callbacks, and status, including next-page failures without discarding already loaded results. Loading, error, and empty states remain distinct. Moment author actions, likes/comments/deep links, private navigation/bookmarks, friend-link submissions, and profile flows retain their application permissions.

Keyboard focus, menu dismissal/return focus, accessible names and state, light/dark contrast, reduced-motion/transparency, responsive reading width, and unobstructed primary controls are presentation responsibilities. They do not replace service-side checks. Decorative layers must not hide the page's meaningful identity or headings from assistive technology.

Flare admin presentation can share task/page primitives and scoped admin styling, but role-filtered navigation, confirmation dialogs, editor flush/unsaved-work protection, Save Token conflicts, section revisions, and secret actions remain governed by the existing application contracts. A visual change cannot imply a successful save or erase a conflicting local draft.

## Compatibility and verification boundary

Retain compatible page props/callbacks and shared routes across all three themes. Changes to the common contract must be checked against every implementation. The [publication decision](0002-separate-public-content-snapshots.md) and [optimistic write/connection decision](0005-optimistic-writes-and-agent-connections.md) apply regardless of theme.

UI-only commits can be reverted independently while keeping the upgraded services, guards, and schema. A theme rollback must not restore an older binary that treats migrated editable metadata as public or bypasses new write guards.

Source review and component tests are distinct from browser verification. Responsive viewport, keyboard, real-session admin, and light/dark interactions require separately recorded evidence. This decision does not assert that manual browser checks, final-SHA Linux builds, release, or production validation have completed.
