// The only way Gituas goes live: npm run ship
//
//   npm run ship                                       every check, then the deploy and the checks after it
//   npm run ship -- --check                            every check, no deploy
//   npm run ship -- --no-golden "why they cannot run"  without the golden conversations; the reason is kept in the deployment's message
//
// Any failed step stops everything. Secrets are read when they are needed and never printed; from the database only names are read.

import { execSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://gituas.com";
const SERVICE = "web";
const GOLDEN = "scripts/golden.mts";
const DEPLOY_WAIT_MS = 25 * 60_000;
const LOG_WAIT_MS = 90_000;
const ERROR_BURST = 10;

/** Pages anybody can open, with a text that is only there when the page really rendered. */
export const PAGES = [
  { path: "/en", text: "Gituas" },
  { path: "/ku", text: "گیتواس" },
  { path: "/ar", text: "Gituas" },
  { path: "/en/pricing", text: "MCP" },
  { path: "/login", text: 'type="email"' },
  { path: "/api/auth/providers", text: "google" },
];

// ---------------------------------------------------------------- the parts without side effects (tests/ops/ship.test.ts) ----------------------------------------------------------------

/**
 * The flags. PowerShell swallows the lone `--`, and npm then keeps the flags for itself and passes them on as npm_config_*: those are read
 * too, so a person who asked for a check only can never start a deploy. Anything unknown stops.
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} env
 * @returns {{ check: boolean, golden: boolean, reason: string, error?: string }}
 */
export function parseArgs(argv, env = {}) {
  const out = { check: env.npm_config_check === "true" || env.npm_config_dry_run === "true", golden: true, reason: "" };
  // npm keeps a mistyped flag for itself too ("--chek"): silence would mean a deploy. npm has no settings of its own with these beginnings.
  const rest = Object.keys(env).filter((k) => /^npm_config_(ch|gold)/.test(k) && k !== "npm_config_check" && k !== "npm_config_golden").map((k) => `--${k.slice(11).replaceAll("_", "-")}`);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check" || a === "--dry-run") out.check = true;
    else if (a === "--no-golden") {
      out.golden = false;
      if (argv[i + 1] && !argv[i + 1].startsWith("--")) out.reason = argv[++i];
    } else if (a.startsWith("--no-golden=")) {
      out.golden = false;
      out.reason = a.slice("--no-golden=".length);
    } else rest.push(a);
  }
  if (env.npm_config_golden !== undefined && (env.npm_config_golden === "" || env.npm_config_golden === "false")) {
    out.golden = false;
    out.reason ||= rest.splice(0).join(" ");
  }
  out.reason = out.reason.replace(/[^\p{L}\p{N} .,:-]/gu, " ").trim().slice(0, 120);
  if (rest.length) return { ...out, error: `unknown: ${rest.join(" ")}` };
  if (!out.golden && out.reason.length < 5) return { ...out, error: '--no-golden needs a reason: npm run ship -- --no-golden "why they cannot run"' };
  return out;
}

/** Why this tree may not be deployed, or null. */
export function gitProblem({ branch, dirty, head, remote }) {
  if (branch !== "master") return `the branch is ${branch || "(none)"}, only master is deployed`;
  if (dirty) return "there are changes that are not committed";
  if (head !== remote) return "this commit and origin/master are not the same: push (or pull) first";
  return null;
}

/**
 * The tables, columns and enum values prisma/schema.prisma expects, by their names in the database.
 * @param {string} text
 * @returns {{ tables: Record<string, string[]>, enums: Record<string, string[]> }}
 */
export function expectedSchema(text) {
  const blocks = [...text.matchAll(/^(model|enum)\s+(\w+)\s*\{([\s\S]*?)^\}/gm)].map(([, kind, name, body]) => ({
    kind,
    name,
    db: /@@map\("([^"]+)"\)/.exec(body)?.[1] ?? name,
    lines: body.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("//") && !l.startsWith("@@")),
  }));
  const models = new Set(blocks.filter((b) => b.kind === "model").map((b) => b.name));
  const tables = {};
  const enums = {};
  for (const b of blocks) {
    const names = b.lines.flatMap((l) => {
      const [field, type] = l.split(/\s+/);
      // A relation is not a column.
      if (b.kind === "model" && (models.has(type?.replace(/[?[\]]/g, "")) || /\s@ignore\b/.test(l))) return [];
      return [/\s@map\("([^"]+)"\)/.exec(l)?.[1] ?? field];
    });
    (b.kind === "model" ? tables : enums)[b.db] = names;
  }
  return { tables, enums };
}

/** What the code expects and the database does not have: "Table", "Table.column" or "Enum: VALUE". What the database has extra is harmless. */
export function missingIn(expected, { columns, labels }) {
  const have = new Map();
  for (const [t, c] of columns) (have.get(t) ?? have.set(t, new Set()).get(t)).add(c);
  const values = new Set(labels.map(([t, v]) => `${t}: ${v}`));
  return [
    ...Object.entries(expected.tables).flatMap(([t, cols]) => (have.has(t) ? cols.filter((c) => !have.get(t).has(c)).map((c) => `${t}.${c}`) : [t])),
    ...Object.entries(expected.enums).flatMap(([t, vals]) => vals.map((v) => `${t}: ${v}`).filter((v) => !values.has(v))),
  ];
}

/** The JSON inside a command's output (a CLI may print a notice before it). */
export function jsonIn(text) {
  const at = text.search(/[[{]/);
  return at < 0 ? null : JSON.parse(text.slice(at));
}

/**
 * The deployments of `railway deployment list --json`, newest first, with the commit our own message carries.
 * @returns {{ id: string, status: string, at: number, sha: string | null }[]}
 */
export function deploymentsOf(json) {
  const list = Array.isArray(json) ? json : (json?.deployments ?? []);
  return list
    .map((d) => ({ id: String(d.id), status: String(d.status), at: Date.parse(d.createdAt) || 0, sha: /\bship ([0-9a-f]{40})\b/.exec(JSON.stringify(d))?.[1] ?? null }))
    .sort((a, b) => b.at - a.at);
}

/** How long Railway keeps the version before running beside the new one (railway.json), in milliseconds. */
export const overlapMs = (railwayJson) => (Number(JSON.parse(railwayJson)?.deploy?.overlapSeconds) || 0) * 1000;

export const deployState = (status) => (status === "SUCCESS" ? "up" : ["FAILED", "CRASHED", "REMOVED", "SKIPPED"].includes(status) ? "down" : "wait");

/**
 * Lines a healthy new version also writes: a page opened before the deploy presses a button of the old build (Next's own words and its "Read more"
 * line), the MCP library's notice about its response mode, npm's own warnings. They come with every deploy and say nothing about this one.
 */
const HARMLESS = /^(?:(?:\[?Error\]?: )?Failed to find Server Action\b|Read more: https:\/\/nextjs\.org\/docs\/messages\/failed-to-find-server-action|responseMode: 'json' drops mid-call notifications|npm warn )/;

/** How many error lines the new version wrote, by the [tag] in front: the lines themselves may hold data and are not printed. */
export function errorLines(jsonl) {
  const tags = {};
  let n = 0;
  for (const raw of jsonl.split(/\r?\n/)) {
    let line;
    try {
      line = JSON.parse(raw);
    } catch {
      continue;
    }
    if (String(line?.level ?? line?.attributes?.level ?? "").toLowerCase() !== "error") continue;
    // The rest of a printed error (its stack, its fields) comes as lines of their own: one error is one, not a burst.
    if (/^(?:\s|at |[}\]]|$)/.test(String(line.message ?? ""))) continue;
    if (HARMLESS.test(String(line.message ?? ""))) continue;
    n++;
    const tag = /\[[\w:-]{2,30}\]/.exec(String(line.message ?? ""))?.[0] ?? "(no tag)";
    tags[tag] = (tags[tag] ?? 0) + 1;
  }
  return { n, tags };
}

export function rollbackSteps(previous) {
  const steps = [
    "",
    `When the deployment itself failed, Railway keeps the earlier version running: open ${SITE}/en first. If the new version is live:`,
    "ROLL BACK NOW to the version before this one:",
    previous
      ? `  1. Railway > project gituas > service ${SERVICE} > Deployments > ${previous.id} > the three dots > Rollback`
      : `  1. Railway > project gituas > service ${SERVICE} > Deployments > the last one that worked > the three dots > Rollback`,
  ];
  if (previous?.sha) {
    steps.push(
      "  or from here, one line after the other (PowerShell and Git Bash alike):",
      `     git worktree add ../gituas-rollback-${previous.sha.slice(0, 7)} ${previous.sha}`,
      `     cd ../gituas-rollback-${previous.sha.slice(0, 7)}`,
      `     railway up --service ${SERVICE} --detach --message "ship ${previous.sha} rollback"`,
      "     (RAILWAY_TOKEN must be set in that shell; it is in .claude/settings.local.json)",
    );
  }
  steps.push(`  2. Check: ${SITE}/en and ${SITE}/login open.`, "  3. Fix on master, then npm run ship again. Database columns that were added can stay.");
  return steps.join("\n");
}

// ---------------------------------------------------------------- the steps ----------------------------------------------------------------

class Stop extends Error {}
const stop = (why) => {
  throw new Stop(why);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const git = (args) => execSync(`git ${args}`, { cwd: ROOT, encoding: "utf8" }).trim();

/** Through the shell, so npx, npm and railway are found on Windows and in Git Bash alike. Only fixed words, ids and hashes reach it. */
function run(command) {
  if (spawnSync(command, { cwd: ROOT, stdio: "inherit", shell: true }).status !== 0) stop(`"${command}" failed`);
}

let token;
function railway(args) {
  token ??= process.env.RAILWAY_TOKEN || readToken();
  if (!token) stop("RAILWAY_TOKEN is not set, and it is not in .claude/settings.local.json either");
  const r = spawnSync(`railway ${args}`, { cwd: ROOT, encoding: "utf8", shell: true, env: { ...process.env, RAILWAY_TOKEN: token }, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) stop(`railway ${args.split(" ")[0]} failed: ${String(r.stderr || r.stdout || "").replaceAll(token, "***").trim().slice(0, 400)}`);
  return r.stdout;
}
function readToken() {
  try {
    return JSON.parse(readFileSync(path.join(ROOT, ".claude", "settings.local.json"), "utf8")).env?.RAILWAY_TOKEN;
  } catch {
    return undefined;
  }
}

function checkGit() {
  git("fetch --quiet origin master");
  const head = git("rev-parse HEAD");
  const problem = gitProblem({ branch: git("rev-parse --abbrev-ref HEAD"), dirty: git("status --porcelain"), head, remote: git("rev-parse origin/master") });
  if (problem) stop(problem);
  return head;
}

/** Reads names only, in a read-only transaction. */
async function checkSchema() {
  let found;
  let client;
  try {
    const { default: pg } = await import("pg");
    const env = readFileSync(path.join(homedir(), ".gituas-secrets", "supabase.env"), "utf8");
    const url = new URL(/^SUPABASE_SESSION_URL=(.+)$/m.exec(env)[1].trim());
    url.searchParams.delete("sslmode");
    const ca = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.exec(readFileSync(path.join(ROOT, "src/lib/db-certs.ts"), "utf8"))[0];
    client = new pg.Client({ connectionString: url.toString(), ssl: { ca, rejectUnauthorized: true }, connectionTimeoutMillis: 20_000, query_timeout: 30_000 });
    await client.connect();
    await client.query("BEGIN TRANSACTION READ ONLY");
    const columns = await client.query({ text: "SELECT table_name::text, column_name::text FROM information_schema.columns WHERE table_schema = 'public'", rowMode: "array" });
    const labels = await client.query({
      text: "SELECT t.typname::text, e.enumlabel::text FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public'",
      rowMode: "array",
    });
    await client.query("ROLLBACK");
    found = { columns: columns.rows, labels: labels.rows };
  } catch (e) {
    // The driver's own message can name the host and the user.
    stop(`the production database could not be read (${e?.code ?? e?.name ?? "unknown error"})`);
  } finally {
    await client?.end().catch(() => undefined);
  }
  const missing = missingIn(expectedSchema(readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")), found);
  if (missing.length) stop(`the production database does not have what this code expects. Add it first (additive, by script):\n  ${missing.join("\n  ")}`);
}

function checkGolden(o) {
  if (!o.golden) return console.log(`left out: ${o.reason}`);
  const how = 'To go on without them, say why: npm run ship -- --no-golden "reason"';
  if (!existsSync(path.join(ROOT, GOLDEN))) stop(`${GOLDEN} is not here. ${how}`);
  if (!process.env.KURDGG_API_KEY?.trim()) {
    stop(`the golden conversations ask the real model: set KURDGG_API_KEY and, as in production, KURDGG_BASE_URL, KURDGG_MODEL and ANTHROPIC_WORKSPACE_ID in this shell. ${how}`);
  }
  run(`npx --yes tsx ${GOLDEN}`);
}

/** The pages that do not answer as they should; each gets three tries. */
async function brokenPages() {
  const broken = [];
  for (const p of PAGES) {
    let why = "";
    for (let i = 0; i < 3; i++) {
      if (i) await sleep(5_000);
      try {
        // The saved language keeps the sign-in page from asking for one first.
        const r = await fetch(SITE + p.path, { headers: { cookie: "gm_lang=en", "user-agent": "gituas-ship" }, signal: AbortSignal.timeout(20_000) });
        const body = await r.text();
        why = r.status !== 200 ? `status ${r.status}` : body.includes(p.text) ? "" : "its known text is missing";
      } catch (e) {
        why = e?.name ?? "no answer";
      }
      if (!why) break;
    }
    if (why) broken.push(`${p.path}: ${why}`);
  }
  return broken;
}

const deployments = () => deploymentsOf(jsonIn(railway(`deployment list --service ${SERVICE} --limit 30 --json`)));

async function waitForDeploy(known) {
  const until = Date.now() + DEPLOY_WAIT_MS;
  let last = "";
  while (Date.now() < until) {
    await sleep(15_000);
    let d;
    try {
      d = deployments().find((x) => !known.has(x.id));
    } catch {
      continue; // one unanswered question to Railway says nothing about the deploy
    }
    if (d && d.status !== last) console.log(`  ${d.id}: ${(last = d.status)}`);
    if (d && deployState(d.status) === "up") return d;
    if (d && deployState(d.status) === "down") stop(`the deployment ended as ${d.status}. See: railway logs --build ${d.id}`);
  }
  return stop("the deployment did not become healthy in 25 minutes");
}

async function main() {
  const o = parseArgs(process.argv.slice(2), process.env);
  if (o.error) stop(o.error);
  let no = 0;
  const step = async (name, f) => {
    console.log(`\n[${++no}] ${name}`);
    return f();
  };

  const head = await step("The tree: master, committed, pushed", checkGit);
  await step("The production database has every table, column and enum value (read only)", checkSchema);
  await step("Types", () => run("npx tsc --noEmit"));
  await step("Tests", () => run("npx vitest run"));
  await step("Golden conversations", () => checkGolden(o));
  await step("Build", () => run("npm run build"));
  await step("The live site as it is now", async () => {
    // Only told: a site that is down must not keep its own repair from going out.
    const broken = await brokenPages();
    console.log(broken.length ? `NOT WELL BEFORE THIS DEPLOY:\n  ${broken.join("\n  ")}` : "well");
  });
  if (o.check) return console.log("\nEvery check passed. Nothing was deployed (--check).");

  // railway up sends the folder as it is at this moment, not the commit: it must still be the one that was checked.
  if ((await step("The tree has not moved since", checkGit)) !== head) stop("the commit changed while the checks ran: start again");
  const before = deployments();
  // Without the list, the version that runs now would be taken for the new one.
  if (!before.length) stop("Railway did not list the deployments of this service");
  const previous = before.find((d) => d.status === "SUCCESS") ?? null;
  try {
    await step("Deploy", () => railway(`up --service ${SERVICE} --detach --message "ship ${head}${o.golden ? "" : ` no golden: ${o.reason}`}"`));
    const live = await step("Waiting for it to be healthy", () => waitForDeploy(new Set(before.map((d) => d.id))));
    await step("The live site", async () => {
      // The version before still answers beside this one for a while: its pages must not be taken for the new ones.
      await sleep(overlapMs(readFileSync(path.join(ROOT, "railway.json"), "utf8")) + 15_000);
      const broken = await brokenPages();
      if (broken.length) stop(`the new version is live and these pages are broken:\n  ${broken.join("\n  ")}`);
    });
    await step("Its first log lines", async () => {
      await sleep(LOG_WAIT_MS);
      let lines;
      try {
        lines = railway(`logs ${live.id} --service ${SERVICE} --deployment --lines 1000 --json`);
      } catch {
        // The pages were just seen working: an unanswered question to Railway is no reason to go back.
        return console.log(`NOT READ: the log did not come. Look yourself: railway logs ${live.id} --lines 200 --filter "@level:error"`);
      }
      const { n, tags } = errorLines(lines);
      console.log(`${n} error lines ${n ? JSON.stringify(tags) : ""}`);
      if (n >= ERROR_BURST) stop(`a burst of errors in the first minutes. See: railway logs ${live.id} --lines 200 --filter "@level:error"`);
    });
  } catch (e) {
    console.error(`\nSTOPPED AFTER THE DEPLOY STARTED: ${e instanceof Stop ? e.message : (e?.name ?? "unknown error")}`);
    console.error(rollbackSteps(previous));
    process.exit(1);
  }
  console.log(`\nLive: ${head.slice(0, 7)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`\nSTOPPED, nothing was deployed: ${e instanceof Stop ? e.message : (e?.message ?? e)}`);
    process.exit(1);
  });
}
