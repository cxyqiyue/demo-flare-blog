import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export function assessPreflight(data, expectedMigrations) {
  const blockers = [];
  const applied = data.history.map((row) => row.name);
  const expectedApplied = expectedMigrations.filter(
    (name) => Number(name.slice(0, 4)) < 32,
  );
  const pending = expectedMigrations.filter((name) => !applied.includes(name));
  if (
    applied.some((name) => !expectedMigrations.includes(name)) ||
    expectedApplied.some((name) => !applied.includes(name))
  ) {
    blockers.push("Unexpected migration history; investigate before release");
  }
  const firstPending = expectedMigrations.findIndex(
    (name) => !applied.includes(name),
  );
  if (
    firstPending >= 0 &&
    expectedMigrations
      .slice(firstPending)
      .some((name) => applied.includes(name))
  ) {
    blockers.push("Migration history contains a gap");
  }
  if (
    data.quickCheck.length !== 1 ||
    Object.values(data.quickCheck[0]).length !== 1 ||
    Object.values(data.quickCheck[0])[0] !== "ok"
  ) {
    blockers.push("Database quick_check did not return ok");
  }
  if (data.foreignKeys.length !== 0)
    blockers.push("Database foreign-key violations require investigation");
  const counts = data.counts[0];
  if (
    data.counts.length !== 1 ||
    !counts ||
    ![
      "system_config_rows",
      "duplicate_default_groups",
      "published_without_snapshot",
    ].every((key) => Number.isSafeInteger(counts[key]) && counts[key] >= 0)
  ) {
    blockers.push("Missing or invalid preflight counts");
  } else {
    if (counts.system_config_rows > 1)
      blockers.push(
        "Multiple system_config rows require an explicit owner reconciliation decision",
      );
    if (counts.duplicate_default_groups !== 0)
      blockers.push("Duplicate default search engines require reconciliation");
    if (counts.published_without_snapshot !== 0)
      blockers.push(
        "Legacy public snapshots require an explicit owner republish decision",
      );
  }
  if (typeof data.bookmark !== "string" || data.bookmark.length < 20)
    blockers.push("No usable Time Travel recovery bookmark");
  return {
    ok: blockers.length === 0,
    blockers,
    counts: counts ?? null,
    appliedMigrations: applied,
    pendingMigrations: pending,
    quickCheck: data.quickCheck,
    foreignKeyViolationCount: data.foreignKeys.length,
    indexes: data.indexes,
    recoveryBookmark: data.bookmark ?? null,
    recoveryPolicy:
      "Manual recovery decision by the repository owner; never automatically restore production",
  };
}

async function main() {
  if (process.env.GITHUB_ACTIONS !== "true")
    throw new Error(
      "Run production preflight through the reviewed GitHub Actions manual job",
    );
  for (const key of [
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
    "D1_DATABASE_ID",
  ]) {
    if (!process.env[key])
      throw new Error(`Missing required production credential: ${key}`);
  }
  const root = fileURLToPath(new URL("..", import.meta.url));
  const directory = path.join(root, ".cache", "production-preflight");
  mkdirSync(directory, { recursive: true });
  const config = path.join(directory, "wrangler.jsonc");
  writeFileSync(
    config,
    JSON.stringify({
      name: "production-readonly-preflight",
      account_id: process.env.CLOUDFLARE_ACCOUNT_ID,
      compatibility_date: "2026-02-17",
      d1_databases: [
        { binding: "DB", database_id: process.env.D1_DATABASE_ID },
      ],
    }),
  );
  const wrangler = path.join(
    root,
    "node_modules",
    "wrangler",
    "bin",
    "wrangler.js",
  );
  function cli(args) {
    let output;
    try {
      output = execFileSync(
        process.execPath,
        [wrangler, ...args, "--config", config],
        {
          cwd: directory,
          env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false" },
          encoding: "utf8",
          timeout: 120000,
          maxBuffer: 4 * 1024 * 1024,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
    } catch {
      throw new Error(
        `Read-only Wrangler ${args.slice(0, 3).join(" ")} failed; credential contents and raw command output are withheld`,
      );
    }
    return JSON.parse(output);
  }
  function query(sql) {
    if (!/^(SELECT|PRAGMA)\b/.test(sql) || sql.slice(0, -1).includes(";"))
      throw new Error("Only one reviewed read-only SQL statement is allowed");
    const result = cli([
      "d1",
      "execute",
      "DB",
      "--remote",
      "--json",
      "--command",
      sql,
    ]);
    if (
      !Array.isArray(result) ||
      result.length !== 1 ||
      result[0].success !== true ||
      !Array.isArray(result[0].results)
    )
      throw new Error("Unexpected D1 response; stop before release");
    return result[0].results;
  }
  const checkedAt = new Date().toISOString();
  const history = query("SELECT name FROM d1_migrations ORDER BY id;");
  const quickCheck = query("PRAGMA quick_check;");
  const foreignKeys = query("PRAGMA foreign_key_check;");
  const counts = query(
    "SELECT (SELECT COUNT(*) FROM system_config) AS system_config_rows, (SELECT COUNT(*) FROM (SELECT owner_id FROM search_engines WHERE is_default = 1 GROUP BY owner_id HAVING COUNT(*) > 1)) AS duplicate_default_groups, (SELECT COUNT(*) FROM posts WHERE status = 'published' AND public_content_json IS NULL) AS published_without_snapshot;",
  );
  const indexes = query(
    "SELECT name, tbl_name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('system_config', 'search_engines', 'posts') ORDER BY name;",
  );
  const bookmark = cli(["d1", "time-travel", "info", "DB", "--json"]).bookmark;
  const migrations = readdirSync(path.join(root, "migrations"))
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort();
  const report = {
    checkedAt,
    revision: process.env.GITHUB_SHA,
    repository: process.env.GITHUB_REPOSITORY,
    databaseIdSha256: createHash("sha256")
      .update(process.env.D1_DATABASE_ID)
      .digest("hex"),
    ...assessPreflight(
      { history, quickCheck, foreignKeys, counts, indexes, bookmark },
      migrations,
    ),
  };
  const rendered = JSON.stringify(report, null, 2);
  console.log(rendered);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `## Read-only production preflight\n\n\`\`\`json\n${rendered}\n\`\`\`\n`,
    );
  if (!report.ok) process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
