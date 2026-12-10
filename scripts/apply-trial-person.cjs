// Trial guard: who connected the account that started a workspace's Free trial (TenantTrial.claimUserId / claimPersonId),
// so one person gets one trial across workspaces. Additive and idempotent: two nullable columns and their indexes; existing
// rows stay null (unknown person, which never blocks). Run before deploying the code that reads them:
//   node scripts/apply-trial-person.cjs
const fs = require("fs");
const path = require("path");
const { Client } = require("C:/Users/Zorin/Desktop/gituas/node_modules/pg");
const env = fs.readFileSync(path.join(process.env.USERPROFILE, ".gituas-secrets", "supabase.env"), "utf8");
const url = new URL((env.match(/^SUPABASE_SESSION_URL=(.+)$/m) || [])[1].trim());
url.searchParams.delete("sslmode");
const ca = fs.readFileSync("C:/Users/Zorin/Desktop/gituas/src/lib/db-certs.ts", "utf8").match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)[0];
const c = new Client({ connectionString: url.toString(), ssl: { ca, rejectUnauthorized: true } });
(async () => {
  await c.connect();
  await c.query(`ALTER TABLE "TenantTrial" ADD COLUMN IF NOT EXISTS "claimUserId" TEXT`);
  await c.query(`ALTER TABLE "TenantTrial" ADD COLUMN IF NOT EXISTS "claimPersonId" TEXT`);
  await c.query(`CREATE INDEX CONCURRENTLY IF NOT EXISTS "TenantTrial_claimUserId_idx" ON "TenantTrial"("claimUserId")`);
  await c.query(`CREATE INDEX CONCURRENTLY IF NOT EXISTS "TenantTrial_claimPersonId_idx" ON "TenantTrial"("claimPersonId")`);
  const cols = await c.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'TenantTrial' AND column_name IN ('claimUserId', 'claimPersonId')`);
  const idx = await c.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'TenantTrial' AND indexname LIKE 'TenantTrial_claim%'`);
  console.log("columns:", cols.rows.map((x) => x.column_name).join(", "));
  console.log("indexes:", idx.rows.map((x) => x.indexname).join(", "));
  await c.end();
})().catch((e) => { console.error("ERR", e.message); process.exit(1); });
