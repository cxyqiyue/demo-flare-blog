import path from "node:path";
import {
  cloudflareTest,
  readD1Migrations,
} from "@cloudflare/vitest-pool-workers";
import { loadEnv } from "vite";
import viteTsConfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const localPreview = process.env.LOCAL_PREVIEW === "true";
  const migrationsPath = path.join(__dirname, "migrations");
  const migrations = await readD1Migrations(migrationsPath);

  return {
    ...(localPreview ? { envDir: false as const } : {}),
    plugins: [
      viteTsConfigPaths({
        projects: ["./tsconfig.json"],
      }),
      cloudflareTest({
        wrangler: {
          configPath:
            (localPreview && process.env.LOCAL_WRANGLER_CONFIG) ||
            "./wrangler.jsonc",
          environment: "test",
        },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            BETTER_AUTH_SECRET:
              "a-very-long-test-secret-that-is-at-least-32-chars-long",
            BETTER_AUTH_URL: "http://localhost:3000",
            ADMIN_EMAIL: "admin@example.com",
            GITHUB_CLIENT_ID: "test-id",
            GITHUB_CLIENT_SECRET: "test-secret",
            CLOUDFLARE_ZONE_ID: "test-zone",
            CLOUDFLARE_PURGE_API_TOKEN: "test-token",
            DOMAIN: "example.com",
            ENVIRONMENT: "test",
          },
        },
        remoteBindings: false,
      }),
    ],
    resolve: {
      alias: {
        "@tanstack/react-start/server-entry": path.join(
          __dirname,
          "./tests/mocks/tanstack-start-mock.ts",
        ),
      },
    },
    test: {
      env: localPreview ? {} : loadEnv("test", process.cwd(), "VITE_"),
      setupFiles: ["./tests/apply-migrations.ts"],
      include: ["src/**/*.integration.test.ts"],
      testTimeout: 50_000,
      hookTimeout: 50_000,
      teardownTimeout: 50_000,
      restoreMocks: true,
    },
  };
});
