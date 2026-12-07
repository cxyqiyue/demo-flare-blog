import { randomUUID } from "node:crypto";
import { appendFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Values arrive through step env, never through shell source interpolation.
export const FORK_ENV_KEYS = [
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
  "D1_DATABASE_ID",
  "KV_NAMESPACE_ID",
  "BUCKET_NAME",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "ADMIN_EMAIL",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "GITHUB_TOKEN",
  "CLOUDFLARE_ZONE_ID",
  "CLOUDFLARE_PURGE_API_TOKEN",
  "DOMAIN",
  "CDN_DOMAIN",
  "ZONE_NAME",
  "UMAMI_SRC",
  "VITE_UMAMI_WEBSITE_ID",
  "PAGEVIEW_SALT",
  "VITE_TURNSTILE_SITE_KEY",
  "THEME",
  "TURNSTILE_SECRET_KEY",
] as const;

export const RUNTIME_SECRET_KEYS = [
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "ADMIN_EMAIL",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "CLOUDFLARE_ZONE_ID",
  "CLOUDFLARE_PURGE_API_TOKEN",
  "DOMAIN",
  "CDN_DOMAIN",
  "VITE_UMAMI_WEBSITE_ID",
  "UMAMI_SRC",
  "PAGEVIEW_SALT",
  "TURNSTILE_SECRET_KEY",
  "GITHUB_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
  // Accepted for legacy deployments; analytics uses the saved admin config.
  "CLOUDFLARE_ANALYTICS_API_TOKEN",
] as const;

type DeploymentEnv = Record<string, string | undefined>;

export function serializeGithubEnv(
  env: DeploymentEnv,
  delimiterFactory: () => string = () => `flare_${randomUUID()}`,
): string {
  return FORK_ENV_KEYS.map((key) => {
    const value = env[key] ?? "";
    let delimiter = delimiterFactory();
    // A value must never be able to terminate its own multiline command.
    while (value.split(/\r?\n/).includes(delimiter)) {
      delimiter = delimiterFactory();
    }
    return `${key}<<${delimiter}\n${value}\n${delimiter}\n`;
  }).join("");
}

export function serializeRuntimeSecrets(env: DeploymentEnv): string {
  const values = Object.fromEntries(
    RUNTIME_SECRET_KEYS.flatMap((key) => {
      const value = env[key];
      // Preserve whitespace and all other characters; only absent/empty is omitted.
      return value === undefined || value === "" ? [] : [[key, value]];
    }),
  );
  return `${JSON.stringify(values, null, 2)}\n`;
}

export function prepareDeploymentEnv(
  mode: string | undefined,
  env: DeploymentEnv,
  runtimeSecretsPath = resolve("secrets.json"),
): void {
  if (mode === "github-env") {
    if (!env.GITHUB_ENV) throw new Error("GITHUB_ENV is required");
    appendFileSync(env.GITHUB_ENV, serializeGithubEnv(env), "utf8");
    return;
  }
  if (mode === "runtime-secrets") {
    writeFileSync(runtimeSecretsPath, serializeRuntimeSecrets(env), {
      encoding: "utf8",
      mode: 0o600,
    });
    return;
  }
  throw new Error("Expected github-env or runtime-secrets mode");
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  prepareDeploymentEnv(process.argv[2], process.env);
}
