import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { expectedSchema } from "../../scripts/ship.mjs";

const SQL = fs.readFileSync(path.join(process.cwd(), "scripts", "apply-partners-3.sql"), "utf8");
const PRISMA = fs.readFileSync(path.join(process.cwd(), "prisma", "schema.prisma"), "utf8");
const code = SQL.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
const up = code.toUpperCase();

describe("apply-partners-3.sql (voided sales) is additive and matches the Prisma schema", () => {
  it("has no destructive words and no UPDATE, INSERT or DELETE FROM", () => {
    for (const word of ["DROP", "RENAME", "ALTER COLUMN", "TRUNCATE", "DELETE FROM"]) expect(up, word).not.toContain(word);
    expect(up.match(/^\s*(UPDATE|INSERT|DELETE)\b/gm) ?? []).toEqual([]);
  });

  it("every create is IF NOT EXISTS and the table names the same columns as the schema", () => {
    for (const m of code.matchAll(/CREATE (UNIQUE )?(TABLE|INDEX)\s+(?!IF NOT EXISTS)/g)) throw new Error(`not guarded: ${m[0]}`);
    const { tables } = expectedSchema(PRISMA) as { tables: Record<string, string[]> };
    expect(tables.PartnerVoid.sort()).toEqual(["createdAt", "id", "invoiceId", "partnerId", "reason"]);
    const body = /CREATE TABLE IF NOT EXISTS "PartnerVoid" \(([\s\S]*?)\n\);/.exec(code)?.[1] ?? "";
    for (const c of tables.PartnerVoid) expect(body, c).toContain(`"${c}"`);
  });

  it("one void per invoice, and no customer data in the table", () => {
    expect(code).toContain(`CREATE UNIQUE INDEX IF NOT EXISTS "PartnerVoid_invoiceId_key" ON "PartnerVoid"("invoiceId");`);
    expect(PRISMA).toMatch(/model PartnerVoid \{[\s\S]*invoiceId\s+String\s+@unique/);
    const table = /CREATE TABLE IF NOT EXISTS "PartnerVoid"[\s\S]*?\n\);/.exec(code)![0];
    for (const word of ["tenantId", "email", "phone", "slug"]) expect(table, word).not.toContain(word);
  });
});
