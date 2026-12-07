import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FORK_ENV_KEYS,
  prepareDeploymentEnv,
  serializeGithubEnv,
  serializeRuntimeSecrets,
} from "./prepare-deployment-env";

// Model the runner's line-delimited file command, not shell evaluation.
function readGithubEnv(contents: string): Record<string, string> {
  const lines = contents.split("\n");
  const values: Record<string, string> = {};
  for (let index = 0; index < lines.length - 1; index++) {
    const [key, delimiter] = lines[index].split("<<");
    if (!key || !delimiter) throw new Error("Invalid synthetic env command");
    const value: string[] = [];
    while (lines[++index] !== delimiter) {
      if (index >= lines.length) throw new Error("Unterminated env command");
      value.push(lines[index]);
    }
    values[key] = value.join("\n");
  }
  return values;
}

const temporaryDirectories: string[] = [];
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

const syntheticValue =
  'quote " slash \\ literal $(touch SHOULD_NOT_RUN) `not-a-command`\nEOF\nINJECTED=value\nlast line\n';

describe("deployment value serialization", () => {
  it("round-trips multiline values and shell metacharacters without injecting env keys", () => {
    const env = Object.fromEntries(
      FORK_ENV_KEYS.map((key) => [key, syntheticValue]),
    );
    const parsed = readGithubEnv(serializeGithubEnv(env));
    expect(Object.keys(parsed)).toEqual([...FORK_ENV_KEYS]);
    expect(parsed).toEqual(env);
    expect(parsed).not.toHaveProperty("INJECTED");
  });

  it("chooses a fresh delimiter if a value contains a complete delimiter line", () => {
    const candidates = ["collision", "safe"];
    const output = serializeGithubEnv(
      { CLOUDFLARE_API_TOKEN: "first\ncollision\nlast" },
      () => candidates.shift() ?? "other-safe",
    );
    expect(readGithubEnv(output).CLOUDFLARE_API_TOKEN).toBe(
      "first\ncollision\nlast",
    );
    expect(output.startsWith("CLOUDFLARE_API_TOKEN<<safe\n")).toBe(true);
  });

  it("emits exactly whitelisted runtime keys and preserves nonempty values verbatim", () => {
    const result = JSON.parse(
      serializeRuntimeSecrets({
        BETTER_AUTH_SECRET: syntheticValue,
        GITHUB_CLIENT_SECRET: 'quote " and backslash \\ and\nnewline',
        PAGEVIEW_SALT: " ",
        CDN_DOMAIN: "",
        UNRELATED_SYNTHETIC_SECRET: "must not be deployed",
        CLOUDFLARE_API_TOKEN: "deployment-only token",
      }),
    );
    expect(result).toEqual({
      BETTER_AUTH_SECRET: syntheticValue,
      GITHUB_CLIENT_SECRET: 'quote " and backslash \\ and\nnewline',
      PAGEVIEW_SALT: " ",
    });
  });

  it("writes runner and runtime files using only synthetic values and no console output", () => {
    const directory = mkdtempSync(join(tmpdir(), "flare-deploy-env-"));
    temporaryDirectories.push(directory);
    const githubEnvPath = join(directory, "github-env");
    const secretsPath = join(directory, "runtime.json");
    const log = vi.spyOn(console, "log");
    const error = vi.spyOn(console, "error");
    const env = {
      GITHUB_ENV: githubEnvPath,
      BETTER_AUTH_SECRET: syntheticValue,
    };
    prepareDeploymentEnv("github-env", env);
    prepareDeploymentEnv("runtime-secrets", env, secretsPath);
    expect(readGithubEnv(readFileSync(githubEnvPath, "utf8"))).toMatchObject({
      BETTER_AUTH_SECRET: syntheticValue,
    });
    expect(JSON.parse(readFileSync(secretsPath, "utf8"))).toEqual({
      BETTER_AUTH_SECRET: syntheticValue,
    });
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("runs the workflow CLI modes without printing values or interpreting shell text", () => {
    const directory = mkdtempSync(join(tmpdir(), "flare-deploy-cli-"));
    temporaryDirectories.push(directory);
    const githubEnvPath = join(directory, "github-env");
    const script = join(process.cwd(), "scripts", "prepare-deployment-env.ts");
    const env = {
      SystemRoot: process.env.SystemRoot,
      GITHUB_ENV: githubEnvPath,
      BETTER_AUTH_SECRET: syntheticValue,
    };
    for (const mode of ["github-env", "runtime-secrets"]) {
      const result = spawnSync(process.execPath, [script, mode], {
        cwd: directory,
        // Deliberately provide only fixture values; never inherit runner secrets.
        env: env as unknown as NodeJS.ProcessEnv,
        encoding: "utf8",
        timeout: 15_000,
      });
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stdout).toBe("");
      expect(result.stderr).toBe("");
    }
    expect(readGithubEnv(readFileSync(githubEnvPath, "utf8"))).toMatchObject({
      BETTER_AUTH_SECRET: syntheticValue,
    });
    expect(
      JSON.parse(readFileSync(join(directory, "secrets.json"), "utf8")),
    ).toEqual({
      BETTER_AUTH_SECRET: syntheticValue,
    });
  }, 40_000);

  it("fails before writes for missing runner destination or an invalid mode", () => {
    expect(() => prepareDeploymentEnv("github-env", {})).toThrow(
      "GITHUB_ENV is required",
    );
    expect(() => prepareDeploymentEnv("invalid", {})).toThrow(
      "Expected github-env or runtime-secrets mode",
    );
  });
});
