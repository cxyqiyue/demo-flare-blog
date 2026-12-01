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
});
