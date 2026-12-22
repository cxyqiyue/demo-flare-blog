# Media access and HTTP reads

Managed Media identity is a provider plus its canonical object key. Current Post authorization runs before any object-store read, signed request or external media fetch. The authorization source is the current D1 state, including current publication, visibility, ownership and password-grant rules. A media URL, Referer or Fetch Metadata header never grants Post access. Import/Export task archives stay excluded from public media aliases. The reference, deletion and remote identity rules in [ADR 0005](adr/0005-optimistic-writes-and-agent-connections.md) remain in force.

## Controlled URLs and compatibility

R2 uses `/images/:key`; other controlled reads use `/media/file/:provider/:key`. Registered external rows must prove the same current provider connection with `providerIdentity`. Missing legacy external identity is `MEDIA_REMOTE_IDENTITY_UNPROVEN`; changed configuration is `MEDIA_PROVIDER_CHANGED`. Neither condition is repaired by assuming that a URL or matching key belongs to the new connection. Existing API-key media can be proxied only when its registered identity strictly matches the current configured provider instance. Unproven legacy rows require separate reconciliation and are not silently adopted.

`resolveProxiedMedia(context, provider, key, expectedProviderIdentity?, readOptions?)` retains the fourth archive identity argument. Its fifth argument allowlists only `method` (`GET` or `HEAD`), a parsed single byte `range`, and `ifRange`. Viewer Cookie, Authorization, arbitrary headers, URLs and fetch options never cross this boundary. WebDAV and repository authentication comes from the already checked configured provider. External fetches omit viewer credentials; redirects are rejected except for the bounded Hugging Face download flow below. S3 uses its signed configured endpoint and bucket.

## Source protection

Public Post lists/details, Moments, visible Comments/replies, session avatars, approved Friend Links, Site Config and About rendered HTML rewrite registered direct URLs into controlled URLs at response time. The rewrite also runs on cache hits, batches Media references per response and preserves Date values. Editable content, raw cached objects and persisted provider URLs remain unchanged. Unregistered external links remain external; they are not fetched through a general-purpose proxy.

Hugging Face resolve downloads are the exception to the general redirect rejection: at most three HTTPS redirects are followed within the huggingface.co/hf.co host families, with standard HTTPS ports and no URL credentials. Cross-origin redirects strip repository Authorization permanently; viewer credentials are never forwarded. GET range headers and HEAD are preserved. Other providers still reject redirects.

Legacy S3 images with no provider identity can be inspected in Settings → Image Hosting → Link legacy S3 images by a super administrator. The owner must confirm that the original account, endpoint and bucket are unchanged. Preview checks up to ten images using authenticated HEAD, exact size/type and a strong ETag or valid Last-Modified. Confirmation rechecks remote metadata and atomically guards the same records, configuration version and deletion reservations before recording the current identity. Changes invalidate the preview. This is a separate, explicit recovery operation; deployment does not silently adopt historical objects or repair deleted files, changed provider connections or arbitrary broken external URLs.

When link mode has never been configured, `protected` is used. An explicitly stored `direct` choice is retained. Protected links combine Referer with `Sec-Fetch-Site`:

- A valid HTTP(S) Referer from the request host, configured own domain or explicit allowlist is accepted. Existing domain matching includes subdomains and treats `www` and the base hostname equivalently. URL-form domain entries and ports are normalized; malformed entries and embedded credentials do not become allowlist hosts.
- With no Referer, browser `same-origin` requests are accepted, including a site's own no-referrer image/video loads. Browser `cross-site` requests are denied even if the general empty-Referer compatibility switch is enabled. This closes the obvious cross-site `referrerpolicy=no-referrer` bypass.
- Other absent-Referer requests use `allowEmptyReferer`. Its existing default is `true`, and an explicit `false` remains effective. This retains direct-open/download and older-client compatibility. Clients without browser metadata can forge or omit these headers, so source protection is not authentication or a storage firewall.
- With a Referer present, a contradictory `same-origin` value does not override a foreign source. Allowed external domains can still embed resources even when the browser correctly marks them cross-site.

Explicit `direct` mode skips source filtering on controlled routes but never skips current Post authorization. Telegram and Discord continue to use controlled proxy URLs for their channel-specific reasons. Arbitrary public provider URLs are outside Worker enforcement; storage/CDN public access must be managed at the provider if access through those URLs must be prevented.

## HTTP contract

R2 and S3 support single `bytes=start-end`, open-ended and suffix ranges for GET. Unsupported, malformed, multiple or unsafe-integer ranges are ignored and return the full object. A valid unsatisfiable range returns empty `416` with `Content-Range: bytes */size`. A matching strong ETag or exact Last-Modified date allows If-Range; weak, invalid or mismatched validators fall back to the full `200`. HEAD ignores Range/If-Range and fetches metadata only.

S3 reads metadata before a range GET and pins the GET to that metadata with `If-Match`, or Last-Modified when no strong ETag exists. If the version changes before the GET (precondition failure), one unconditional full GET returns the current `200` and its own metadata. An origin that ignores Range remains a full `200`; it is not relabeled `206`. Returned partial status, offsets, total length and payload length must agree. Small S3 buffers are also checked against the declared Content-Length.

The Hono boundary preserves only validated `200`, `206` and `416`, and only the relevant Content-Type, Content-Length, ETag, Last-Modified, Accept-Ranges and Content-Range headers. Partial Content-Range must match the actual requested range and If-Range. Invalid upstream metadata or redirects produce a controlled `502`. HEAD and 416 never forward a body. Upstream Set-Cookie, Location and cache directives are not forwarded. All controlled media responses, including denial, missing object and upstream failure, retain `private, no-store` for browser and shared-cache headers. Protected Post media is excluded from shared image transformations.

## Verification boundary

Image consumers use the router request origin consistently during SSR and hydration. Same-origin image requests retain the normal source policy; unrelated external images omit the page Referer and do not require CORS. Preload hints use the same policy as their images, including decorative default-theme backgrounds and the Fuwari banner. All three Post image renderers expose retry after a load failure, detect failures completed before hydration, and reset when the source changes. These behaviors cannot restore a missing or forbidden upstream object.

Node tests exercise the S3 SDK command inputs, HEAD body avoidance, range/validator combinations, conditional version changes, current/legacy connection identity, fetch allowlisting, source normalization and the real Hono handlers against local D1 authorization with a mocked origin. Those tests do not establish live provider behavior.

The targeted Worker integration suites now pass on the Windows host: 41 cases cover the real handlers, local D1 authorization, R2 aliases and S3 reads with controlled origins. A real browser/video seek and signed reads against the deployment's actual private S3-compatible provider remain separate checks. Public read-only production probes cannot prove the stored link settings, private bucket ACLs, current provider identity digests or authenticated private/password Post behavior. No credentials or production configuration need be read or changed to run the local checks.
