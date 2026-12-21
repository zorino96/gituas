import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { expectedSchema } from "../../scripts/ship.mjs";

const SQL = fs.readFileSync(path.join(process.cwd(), "scripts", "apply-partners-2.sql"), "utf8");
const PRISMA = fs.readFileSync(path.join(process.cwd(), "prisma", "schema.prisma"), "utf8");
const code = SQL.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
const up = code.toUpperCase();

describe("apply-partners-2.sql is additive and matches the Prisma schema", () => {
  it("has no destructive words and only one UPDATE: the backfill of the new empty column", () => {
    for (const word of ["DROP", "RENAME", "ALTER COLUMN", "TRUNCATE", "DELETE FROM"]) expect(up, word).not.toContain(word);
    expect(up.match(/^UPDATE /gm) ?? []).toHaveLength(1);
    expect(code).toContain(`WHERE t."id" = n."id" AND t."referralSeq" IS NULL;`);
    expect(code).toContain(`x."referralSeq" IS NULL`);
  });

  it("adds Tenant.referralSeq as a nullable column, if not there, and its unique key after the backfill", () => {
    expect(code).toContain(`ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "referralSeq" INTEGER;`);
    expect(code.split("\n").find((l) => l.includes(`"referralSeq" INTEGER`))).not.toMatch(/NOT NULL|DEFAULT/i);
    expect(code.indexOf("UNIQUE INDEX")).toBeGreaterThan(code.indexOf("UPDATE"));
    expect(code).toContain(`CREATE UNIQUE INDEX IF NOT EXISTS "Tenant_referredByPartnerId_referralSeq_key" ON "Tenant"("referredByPartnerId", "referralSeq");`);
    expect(PRISMA).toMatch(/model Tenant \{[\s\S]*referralSeq\s+Int\?[\s\S]*@@unique\(\[referredByPartnerId, referralSeq\]\)/);
  });

  it("every create is IF NOT EXISTS, and the tables name the same columns as the schema", () => {
    for (const m of code.matchAll(/CREATE (UNIQUE )?(TABLE|INDEX)\s+(?!IF NOT EXISTS)/g)) throw new Error(`not guarded: ${m[0]}`);
    const { tables } = expectedSchema(PRISMA) as { tables: Record<string, string[]> };
    expect(tables.PartnerEarning.sort()).toEqual(["costsIqd", "feeIqd", "frozenAt", "id", "invoiceId", "paidAt", "partnerId", "parts", "periodEnd", "planCode", "product", "profitIqd", "revenueIqd", "shareIqd", "shopNo"]);
    expect(tables.PartnerPayout.sort()).toEqual(["amountIqd", "createdAt", "id", "note", "paidAt", "partnerId"]);
    expect(tables.Tenant).toEqual(expect.arrayContaining(["referralSeq"]));
    for (const t of ["PartnerEarning", "PartnerPayout"]) {
      const body = new RegExp(`CREATE TABLE IF NOT EXISTS "${t}" \\(([\\s\\S]*?)\\n\\);`).exec(code)?.[1] ?? "";
      expect(body, t).not.toBe("");
      for (const c of tables[t]) expect(body, `${t}.${c}`).toContain(`"${c}"`);
    }
  });

  it("one earning per invoice and no customer data in either table", () => {
    expect(code).toContain(`CREATE UNIQUE INDEX IF NOT EXISTS "PartnerEarning_invoiceId_key" ON "PartnerEarning"("invoiceId");`);
    expect(PRISMA).toMatch(/model PartnerEarning \{[\s\S]*invoiceId\s+String\s+@unique/);
    for (const word of ["tenantId", "email", "phone", "slug"]) {
      const tables = code.match(/CREATE TABLE IF NOT EXISTS "Partner(Earning|Payout)"[\s\S]*?\n\);/g)!.join("\n");
      expect(tables, word).not.toContain(word);
    }
  });
});
