export interface PurgeCdnOptions {
  zoneId?: string;
  apiToken?: string;
  hosts: Array<string | undefined>;
}

export async function purgeCdnCache(
  options: PurgeCdnOptions,
  fetcher: typeof fetch = fetch,
) {
  const hosts = [
    ...new Set(
      options.hosts
        .filter(
          (host): host is string =>
            typeof host === "string" && host.trim().length > 0,
        )
        .map((host) => host.trim()),
    ),
  ];
  if (
    !options.zoneId?.trim() ||
    !options.apiToken?.trim() ||
    hosts.length === 0
  ) {
    throw new Error(
      "CDN purge requires a zone, API token and at least one host.",
    );
  }
  let response: Response;
  try {
    response = await fetcher(
      "https://api.cloudflare.com/client/v4/zones/" +
        encodeURIComponent(options.zoneId.trim()) +
        "/purge_cache",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + options.apiToken.trim(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ hosts }),
        signal: AbortSignal.timeout(30000),
      },
    );
  } catch {
    throw new Error("CDN purge network request failed.");
  }
  if (!response.ok) {
    throw new Error("CDN purge request failed (HTTP " + response.status + ").");
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("CDN purge returned invalid JSON.");
  }
  if (!payload || typeof payload !== "object") {
    throw new Error("CDN purge did not confirm success.");
  }
  const success = (payload as Record<string, unknown>).success;
  const errors = (payload as Record<string, unknown>).errors;
  if (success !== true || !Array.isArray(errors) || errors.length !== 0) {
    throw new Error("CDN purge did not confirm success.");
  }
  return { success: true as const, hostCount: hosts.length };
}

if (import.meta.main) {
  void purgeCdnCache({
    zoneId: process.env.CLOUDFLARE_ZONE_ID,
    apiToken: process.env.CLOUDFLARE_PURGE_API_TOKEN,
    hosts: [process.env.DOMAIN, process.env.CDN_DOMAIN],
  })
    .then(() => {
      console.log("CDN cache purge confirmed for configured hosts.");
    })
    .catch((error: unknown) => {
      console.error(
        error instanceof Error ? error.message : "CDN purge failed.",
      );
      process.exitCode = 1;
    });
}
