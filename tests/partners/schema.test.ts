import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { expectedSchema } from "../../scripts/ship.mjs";

const SQL = fs.readFileSync(path.join(process.cwd(), "scripts", "apply-partners.sql"), "utf8");
const PRISMA = fs.readFileSync(path.join(process.cwd(), "prisma", "schema.prisma"), "utf8");
const code = SQL.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

describe("apply-partners.sql is additive and matches the Prisma schema", () => {
  it("has no destructive words", () => {
    const up = code.toUpperCase();
    for (const word of ["DROP", "RENAME", "ALTER COLUMN", "TRUNCATE", "DELETE FROM"]) expect(up, word).not.toContain(word);
    expect(up).not.toMatch(/^\s*UPDATE /m);
  });

  it("alters Tenant only by adding the two nullable columns", () => {
    const alters = code.split("\n").filter((l) => /^ALTER TABLE "Tenant"/.test(l.trim()) && /ADD COLUMN/.test(l));
    expect(alters).toHaveLength(2);
    for (const l of alters) expect(l).not.toMatch(/NOT NULL|DEFAULT/i);
    expect(code).toContain(`"referredByPartnerId" TEXT`);
    expect(code).toContain(`"referredAt" TIMESTAMP(3)`);
  });

  it("names the same tables and columns as the schema", () => {
    const { tables } = expectedSchema(PRISMA) as { tables: Record<string, string[]> };
    expect(tables.Partner.sort()).toEqual(["active", "code", "createdAt", "email", "id", "name"]);
    expect(tables.PartnerClick.sort()).toEqual(["count", "day", "partnerId"]);
    expect(tables.Tenant).toEqual(expect.arrayContaining(["referredByPartnerId", "referredAt"]));
    for (const col of [...tables.Partner.map((c) => ["Partner", c]), ...tables.PartnerClick.map((c) => ["PartnerClick", c])]) {
      const [t, c] = col;
      const body = new RegExp(`CREATE TABLE IF NOT EXISTS "${t}" \\(([\\s\\S]*?)\\n\\);`).exec(code)?.[0] ?? "";
      expect(code, `${t}.${c}`).toContain(`CREATE TABLE IF NOT EXISTS "${t}"`);
      expect(body || code, `${t}.${c}`).toContain(`"${c}"`);
    }
  });

  it("holds the unique keys and the click key", () => {
    expect(code).toContain(`UNIQUE INDEX IF NOT EXISTS "Partner_email_key"`);
    expect(code).toContain(`UNIQUE INDEX IF NOT EXISTS "Partner_code_key"`);
    expect(code).toContain(`PRIMARY KEY ("partnerId", "day")`);
    expect(PRISMA).toMatch(/model PartnerClick \{[\s\S]*@@id\(\[partnerId, day\]\)/);
    expect(PRISMA).toMatch(/model Tenant \{[\s\S]*@@index\(\[referredByPartnerId\]\)/);
  });
});
