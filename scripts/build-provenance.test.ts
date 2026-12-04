import { describe, expect, it } from "vitest";
import { getBuildProvenance } from "./build-provenance";

describe("public build provenance", () => {
  it("embeds only validated repo and commit, excluding secrets", () => {
    expect(
      getBuildProvenance({
        GITHUB_REPOSITORY: "person/blog",
        GITHUB_SHA: "A".repeat(40),
        GITHUB_TOKEN: "never-embed",
        UPSTREAM_SYNC_TOKEN: "actions-only",
      }),
    ).toEqual({ repository: "person/blog", sha: "a".repeat(40) });
  });
  it.each([
    {},
    { GITHUB_REPOSITORY: "https://github.com/person/blog", GITHUB_SHA: "HEAD" },
    { GITHUB_REPOSITORY: "person/blog/../other", GITHUB_SHA: "abc" },
    { GITHUB_REPOSITORY: "../blog", GITHUB_SHA: "1".repeat(41) },
    { GITHUB_REPOSITORY: "person/..", GITHUB_SHA: "invalid" },
  ])("keeps missing or invalid metadata unknown", (env) => {
    expect(getBuildProvenance(env)).toEqual({ repository: null, sha: null });
  });
  it.each([
    "person/.",
    "person/..",
    "person/blog\n",
  ])("rejects invalid repositories independently of a valid commit: %s", (repository) => {
    expect(
      getBuildProvenance({
        GITHUB_REPOSITORY: repository,
        GITHUB_SHA: "a".repeat(40),
      }),
    ).toEqual({ repository: null, sha: "a".repeat(40) });
  });
  it("rejects trailing whitespace in a commit independently of a valid repository", () => {
    expect(
      getBuildProvenance({
        GITHUB_REPOSITORY: "person/blog",
        GITHUB_SHA: `${"a".repeat(40)}\n`,
      }),
    ).toEqual({ repository: "person/blog", sha: null });
  });
});
