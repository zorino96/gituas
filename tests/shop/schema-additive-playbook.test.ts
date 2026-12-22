import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The shop playbook database script must only ADD one new table.
const SQL = fs.readFileSync(path.join(process.cwd(), "scripts", "apply-shop-playbook.sql"), "utf8").replace(/\r/g, "");
const PRISMA = fs.readFileSync(path.join(process.cwd(), "prisma", "schema.prisma"), "utf8").replace(/\r/g, "");

const body = SQL.split("\n").filter((l) => !l.startsWith("--")).join("\n");
const table = body.match(/CREATE TABLE IF NOT EXISTS "ShopPlaybook" \(([\s\S]*?)\n\);/)?.[1] ?? "";
const sqlCols = [...table.matchAll(/^\s+"(\w+)"\s+(\S+?)( NOT NULL)?( DEFAULT [^,]+)?,$/gm)].map((m) => [m[1], m[2], !!m[3]] as const);
const model = PRISMA.match(/model ShopPlaybook \{([\s\S]*?)\n\}/)?.[1] ?? "";
const types: Record<string, string> = { TEXT: "String", JSONB: "Json", INTEGER: "Int", "TIMESTAMP(3)": "DateTime" };

describe("apply-shop-playbook.sql is additive", () => {
  it("has no destructive or altering statements", () => {
    const upper = body.toUpperCase().replace(/ON (DELETE|UPDATE) CASCADE/g, "");
    for (const word of ["DROP", "RENAME", "ALTER COLUMN", "TRUNCATE", "DELETE", "UPDATE ", "INSERT"]) {
      expect(upper, word).not.toContain(word);
    }
  });

  it("only creates its own table and indexes, safe to run twice", () => {
    for (const line of body.split("\n").filter((l) => /^CREATE\b/.test(l))) expect(line).toContain("IF NOT EXISTS");
    const altered = [...body.matchAll(/ALTER TABLE "(\w+)"/g)].map((m) => m[1]);
    expect(altered).toEqual(["ShopPlaybook"]);
  });

  it("has the same columns as the Prisma model", () => {
    const fields = [...model.matchAll(/^\s+(\w+)\s+(String|Json|Int|DateTime)(\?)?(\s|$)/gm)].map((m) => [m[1], m[2], !m[3]]);
    expect(fields.length).toBeGreaterThan(0);
    expect(sqlCols.map(([name, type, required]) => [name, types[type], required])).toEqual(fields);
  });
});
