import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("deploy mutation ordering", () => {
  it("builds before live secrets and disables cancellation mid-deploy", () => {
    const workflow = readFileSync(".github/workflows/deploy.yml", "utf8");
    expect(workflow.indexOf("run: bun run build")).toBeLessThan(
      workflow.indexOf("wrangler secret bulk"),
    );
    expect(workflow.match(/bun run build/g)).toHaveLength(1);
    expect(workflow).toContain("cancel-in-progress: false");
    expect(workflow.indexOf("run: bun run build")).toBeLessThan(
      workflow.indexOf("run: bun run scripts/ensure-cdn-cname.ts"),
    );
  });

  it("restricts production credentials to main and queues production operations", () => {
    const deploy = readFileSync(".github/workflows/deploy.yml", "utf8");
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const deployJob = deploy.split("  deploy:\n")[1]?.split("    steps:\n")[0];
    const preflightJob = ci
      .split("\n  production_preflight:\n")[1]
      ?.split("    steps:\n")[0];
    expect(deployJob).toContain("if: github.ref == 'refs/heads/main'");
    expect(preflightJob).toContain("github.event_name == 'workflow_dispatch'");
    expect(preflightJob).toContain("inputs.production_preflight == true");
    expect(preflightJob).toContain("github.ref == 'refs/heads/main'");
    for (const concurrency of [deploy.split("on:\n")[0], preflightJob]) {
      expect(concurrency).toContain("group: production-operations");
      expect(concurrency).toContain("queue: max");
      expect(concurrency).toContain("cancel-in-progress: false");
    }
  });

  it("passes fork secrets and route defaults as environment values", () => {
    const workflow = readFileSync(".github/workflows/deploy.yml", "utf8");
    const commands: string[] = [];
    let inRunBlock = false;
    for (const line of workflow.split("\n")) {
      if (/^ {8}run:/.test(line)) {
        commands.push(line);
        inRunBlock = line.trimEnd().endsWith("|");
      } else if (inRunBlock && /^(?: {10}|\s*$)/.test(line)) {
        commands.push(line);
      } else {
        inRunBlock = false;
      }
    }
    const source = commands.join("\n");
    expect(source).not.toMatch(/\$\{\{\s*(?:secrets|vars)\./);
    expect(source).toContain(
      "node scripts/prepare-deployment-env.ts github-env",
    );
    expect(source).toContain(
      "node scripts/prepare-deployment-env.ts runtime-secrets",
    );
    expect(workflow).toContain("GITHUB_CLIENT_ID: ${{ secrets.GH_CLIENT_ID }}");
    expect(workflow).toContain(
      "GITHUB_CLIENT_SECRET: ${{ secrets.GH_CLIENT_SECRET }}",
    );
    expect(workflow).toContain("ROUTE_FALLBACK: ${{ vars.ROUTE }}");
    expect(source).toContain('export ROUTE="${ROUTE:-$ROUTE_FALLBACK}"');
    expect(source).toContain(
      'export CUSTOM_DOMAIN="${CUSTOM_DOMAIN:-$CUSTOM_DOMAIN_FALLBACK}"',
    );
  });

  it("builds all supported themes after the existing quality checks", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const builds = ci.split("  theme_builds:\n")[1];
    expect(builds).toContain("needs: quality");
    expect(builds).toContain("theme: [default, flare, fuwari]");
    expect(builds).toContain("THEME: ${{ matrix.theme }}");
    expect(builds).toContain("run: bun run build");
    expect(builds).not.toContain("secrets.");
    expect(ci).toContain("run: bun run test:node --maxWorkers=2");
    expect(ci).toContain("run: bun run test --maxWorkers=2");
  });
});
