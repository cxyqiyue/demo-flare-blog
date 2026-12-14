import path from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import viteTsConfigPaths from "vite-tsconfig-paths";
import { z } from "zod";
import packageJson from "./package.json";
import { getBuildProvenance } from "./scripts/build-provenance";
import { paraglideOptions } from "./scripts/paraglide-options";

import { themeNames, themes } from "./src/features/theme/registry";

const buildEnvSchema = z.object({
  THEME: z.enum(themeNames).catch("default"),
});

const config = defineConfig(({ mode }) => {
  const localPreview = process.env.LOCAL_PREVIEW === "true";
  // Local validation must not load a checkout's production environment files.
  const env = localPreview ? process.env : loadEnv(mode, process.cwd(), "");
  const buildEnv = buildEnvSchema.parse(env);
  const provenance = getBuildProvenance(process.env);
  return {
    ...(localPreview ? { envDir: false as const } : {}),
    define: {
      __APP_VERSION__: JSON.stringify(packageJson.version),
      __BUILD_REPOSITORY__: JSON.stringify(provenance.repository),
      __BUILD_SHA__: JSON.stringify(provenance.sha),
      __THEME_NAME__: JSON.stringify(buildEnv.THEME),
      __THEME_CONFIG__: JSON.stringify(themes[buildEnv.THEME]),
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
        "@theme": path.resolve(
          __dirname,
          `src/features/theme/themes/${buildEnv.THEME}`,
        ),
      },
    },
    plugins: [
      // Force @smithy/core/config to resolve to the Node variant instead of
      // the browser stub (which exports a Symbol instead of loadConfig).
      // The Cloudflare vite-plugin includes "browser" in its SSR conditions,
      // causing @smithy/core/config → index.browser.js → loadConfig = Symbol.
      {
        name: "fix-aws-sdk-loadconfig",
        enforce: "pre",
        resolveId(source) {
          const nodeModulesMap: Record<string, string> = {
            "@smithy/core/config": "submodules/config/index.js",
            "@smithy/core/serde": "submodules/serde/index.js",
            "@smithy/core/checksum": "submodules/checksum/index.js",
            "@smithy/core/retry": "submodules/retry/index.js",
          };
          const subPath = nodeModulesMap[source];
          if (subPath) {
            return path.resolve(
              __dirname,
              `node_modules/@smithy/core/dist-es/${subPath}`,
            );
          }
        },
      },
      paraglideVitePlugin(paraglideOptions),
      cloudflare({
        ...(localPreview && process.env.LOCAL_WRANGLER_CONFIG
          ? { configPath: process.env.LOCAL_WRANGLER_CONFIG }
          : {}),
        remoteBindings: !localPreview,
        viteEnvironment: {
          name: "ssr",
        },
      }),
      viteTsConfigPaths({
        projects: ["./tsconfig.json"],
      }),
      tailwindcss(),
      devtools(),
      tanstackStart({
        importProtection: {
          enabled: false,
        },
      }),
      viteReact(),
    ],
  };
});

export default config;
