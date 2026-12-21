import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Phase 2 database script must only ADD: no drops, renames, type changes or data removal.
const SQL = fs.readFileSync(path.join(process.cwd(), "scripts", "apply-telegram-2.sql"), "utf8");
const PRISMA = fs.readFileSync(path.join(process.cwd(), "prisma", "schema.prisma"), "utf8");

// Everything except the bodies of CREATE TABLE statements (column lists may use NOT NULL).
function outsideCreateTableBodies(sql: string): string {
  return sql.replace(/CREATE TABLE IF NOT EXISTS "[^"]+" \([\s\S]*?\n\);/g, "");
}

describe("apply-telegram-2.sql is additive", () => {
  it("contains no destructive or altering statements", () => {
    const body = outsideCreateTableBodies(SQL).toUpperCase();
    for (const word of ["DROP", "RENAME", "ALTER COLUMN", "NOT NULL", "TRUNCATE", "DELETE", "UPDATE "]) {
      expect(body, word).not.toContain(word);
    }
  });

  it("only ALTERs Store by adding columns", () => {
    const alters = SQL.split("\n").filter((l) => /^ALTER\b/.test(l));
    expect(alters).toHaveLength(1);
    expect(alters[0]).toMatch(/^ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS/);
    expect(alters[0]).not.toMatch(/DEFAULT/i);
  });

  it("makes every CREATE idempotent", () => {
    const creates = SQL.split("\n").filter((l) => /^CREATE\b/.test(l));
    expect(creates.length).toBeGreaterThan(0);
    for (const line of creates) {
      expect(line).toMatch(/IF NOT EXISTS/);
    }
  });

  it("keeps the phase 1 TELEGRAM enum values in the Prisma schema", () => {
    expect(PRISMA).toMatch(/enum OAuthProvider \{[\s\S]*?\bTELEGRAM\b[\s\S]*?\}/);
    expect(PRISMA).toMatch(/enum Platform \{[\s\S]*?\bTELEGRAM\b[\s\S]*?\}/);
  });

  it("creates a table for every new Prisma model", () => {
    for (const model of [
      "TelegramChat",
      "TelegramChatStat",
      "TelegramPost",
      "TelegramContact",
      "TelegramStart",
      "TelegramBusinessConnection",
    ]) {
      expect(PRISMA).toMatch(new RegExp(`model ${model} \\{`));
      expect(SQL).toMatch(new RegExp(`CREATE TABLE IF NOT EXISTS "${model}"`));
    }
  });
});
