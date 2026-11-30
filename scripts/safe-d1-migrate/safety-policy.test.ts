import { describe, expect, it } from "vitest";
import { shouldRestoreMigrationSnapshot } from "./safety-policy";

describe("shouldRestoreMigrationSnapshot", () => {
  it("restores a started local migration when rollback is enabled", () => {
    expect(shouldRestoreMigrationSnapshot("local", true, true)).toBe(true);
  });

  it.each([
    ["remote target", "remote", true, true],
    ["disabled rollback", "local", false, true],
    ["migration not started", "local", true, false],
  ] as const)("does not auto-restore for %s", (_label, target, autoRollback, started) => {
    expect(shouldRestoreMigrationSnapshot(target, autoRollback, started)).toBe(
      false,
    );
  });
});
