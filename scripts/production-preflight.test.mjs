import assert from "node:assert/strict";
import test from "node:test";
import { assessPreflight } from "./production-preflight.mjs";

const migrations = [
  "0000_initial.sql",
  "0031_baseline.sql",
  "0032_generation.sql",
  "0033_defaults.sql",
];
function data() {
  return {
    history: [{ name: migrations[0] }, { name: migrations[1] }],
    quickCheck: [{ quick_check: "ok" }],
    foreignKeys: [],
    counts: [
      {
        system_config_rows: 1,
        duplicate_default_groups: 0,
        published_without_snapshot: 0,
      },
    ],
    indexes: [{ name: "existing_index", tbl_name: "posts" }],
    bookmark: "00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683",
  };
}

test("accepts an intact production baseline and retains pending migrations and recovery bookmark", () => {
  const result = assessPreflight(data(), migrations);
  assert.equal(result.ok, true);
  assert.deepEqual(result.pendingMigrations, migrations.slice(2));
  assert.equal(result.recoveryBookmark, data().bookmark);
});

test("does not accept duplicate configuration rows", () => {
  const input = data();
  input.counts[0].system_config_rows = 2;
  assert.equal(assessPreflight(input, migrations).ok, false);
});

test("does not accept missing public snapshots or conflicting default engines", () => {
  for (const key of [
    "published_without_snapshot",
    "duplicate_default_groups",
  ]) {
    const input = data();
    input.counts[0][key] = 1;
    assert.equal(assessPreflight(input, migrations).ok, false);
  }
});

test("fails closed on malformed or missing counts instead of treating them as zero", () => {
  for (const counts of [
    [],
    [{}],
    [
      {
        system_config_rows: "1",
        duplicate_default_groups: 0,
        published_without_snapshot: 0,
      },
    ],
  ]) {
    const input = data();
    input.counts = counts;
    assert.equal(assessPreflight(input, migrations).ok, false);
  }
});

test("requires clean quick_check and foreign-key checks", () => {
  const input = data();
  input.quickCheck = [{ quick_check: "corruption detected" }];
  input.foreignKeys = [{ table: "posts", rowid: 1 }];
  assert.equal(assessPreflight(input, migrations).blockers.length, 2);
});

test("rejects missing baseline migrations, unknown migrations and noncontiguous application", () => {
  for (const history of [
    [],
    [{ name: "unknown.sql" }],
    [...data().history, { name: migrations[3] }],
  ]) {
    const input = data();
    input.history = history;
    assert.equal(assessPreflight(input, migrations).ok, false);
  }
});

test("requires an actual recovery bookmark", () => {
  const input = data();
  input.bookmark = undefined;
  assert.equal(assessPreflight(input, migrations).ok, false);
});
