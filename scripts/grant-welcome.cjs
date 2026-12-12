// One-off: give the welcome gift (src/lib/billing/welcome.ts) to workspaces that already exist, created on or after a date.
// New workspaces get it by themselves (creditOf in src/lib/ai/credit.ts); this is for those created before that code was live.
// The date is compared in UTC ("createdAt" is a timestamp without time zone, and node-pg would send a Date in local time).
// Idempotent: the same once-ever mark as the app (a Usage row "welcome"/"welcome_tokens"), inserted and credited in ONE statement,
// so a workspace is never given it twice, whether by this script run again or by the app. Prints only counts.
//   node scripts/grant-welcome.cjs 2026-12-11T19:00:00Z            (dry run: how many would get it)
//   node scripts/grant-welcome.cjs 2026-12-11T19:00:00Z --apply    (gives it)
const fs = require("fs");
const path = require("path");
const { Client } = require("C:/Users/Zorin/Desktop/gituas/node_modules/pg");

const ROOT = "C:/Users/Zorin/Desktop/gituas";
const since = new Date(process.argv[2] || "");
const apply = process.argv.includes("--apply");
if (Number.isNaN(since.getTime())) {
  console.error("usage: node scripts/grant-welcome.cjs <ISO date> [--apply]");
  process.exit(1);
}

// The amount is read from the app's own constants, so the script can never give a different gift than the app.
const src = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const num = (text, re, what) => {
  const m = text.match(re);
  if (!m) throw new Error(`cannot read ${what}`);
  return Number(m[1].replace(/_/g, ""));
};
const welcome = src("src/lib/billing/welcome.ts");
const tokens = num(welcome, /export const WELCOME_TOKENS = ([\d_]+);/, "WELCOME_TOKENS");
const mixIn = num(welcome, /WELCOME_MIX = \{ in: ([\d.]+),/, "WELCOME_MIX.in");
const mixOut = num(welcome, /WELCOME_MIX = \{ in: [\d.]+, out: ([\d.]+) \}/, "WELCOME_MIX.out");
const models = src("src/lib/ai/models.ts");
const pIn = num(models, /haiku: \{ in: ([\d.]+), out: [\d.]+ \}/, "Haiku input price");
const pOut = num(models, /haiku: \{ in: [\d.]+, out: ([\d.]+) \}/, "Haiku output price");
const margin = num(src("src/lib/billing/prices.ts"), /export const TOPUP_MARGIN = ([\d.]+);/, "TOPUP_MARGIN");
const creditUsd = ((tokens * (mixIn * pIn + mixOut * pOut)) / 1e6) * (1 + margin);
if (!(creditUsd > 0 && creditUsd < 1)) throw new Error(`unexpected welcome amount ${creditUsd}`);

const env = fs.readFileSync(path.join(process.env.USERPROFILE, ".gituas-secrets", "supabase.env"), "utf8");
const url = new URL((env.match(/^SUPABASE_SESSION_URL=(.+)$/m) || [])[1].trim());
url.searchParams.delete("sslmode");
const ca = src("src/lib/db-certs.ts").match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)[0];
const c = new Client({ connectionString: url.toString(), ssl: { ca, rejectUnauthorized: true } });

(async () => {
  await c.connect();
  const counts = await c.query(
    `SELECT count(*)::int AS created,
            count(u."tenantId")::int AS already
       FROM "Tenant" t
       LEFT JOIN "Usage" u ON u."tenantId" = t."id" AND u."month" = 'welcome' AND u."metric" = 'welcome_tokens'
      WHERE t."createdAt" >= ($1::timestamptz AT TIME ZONE 'UTC')`,
    [since.toISOString()],
  );
  const { created, already } = counts.rows[0];
  console.log(`welcome: ${tokens} tokens = ${creditUsd.toFixed(6)} USD of balance each`);
  console.log(`workspaces created since ${since.toISOString()}: ${created}; already given: ${already}; to give: ${created - already}`);
  if (apply) {
    const r = await c.query(
      `WITH mark AS (
         INSERT INTO "Usage" ("tenantId", "month", "metric", "count")
         SELECT t."id", 'welcome', 'welcome_tokens', $2 FROM "Tenant" t WHERE t."createdAt" >= ($1::timestamptz AT TIME ZONE 'UTC')
         ON CONFLICT DO NOTHING
         RETURNING "tenantId")
       UPDATE "Tenant" t SET "aiCreditUsd" = COALESCE(t."aiCreditUsd", 0) + $3::double precision
         FROM mark WHERE t."id" = mark."tenantId"`,
      [since.toISOString(), Math.round(creditUsd * 1e6), creditUsd],
    );
    console.log(`given now: ${r.rowCount}`);
  } else {
    console.log("dry run: nothing changed (add --apply to give it)");
  }
  await c.end();
})().catch((e) => {
  console.error("ERR", e.message);
  process.exit(1);
});
