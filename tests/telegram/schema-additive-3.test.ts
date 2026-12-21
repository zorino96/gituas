import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Owner alerts database script must only ADD nullable columns to Store.
const SQL = fs.readFileSync(path.join(process.cwd(), "scripts", "apply-telegram-3.sql"), "utf8");
const PRISMA = fs.readFileSync(path.join(process.cwd(), "prisma", "schema.prisma"), "utf8");

const alter = SQL.split("\n").filter((l) => /^ALTER\b/.test(l));
const sqlCols = [...(alter[0] ?? "").matchAll(/ADD COLUMN IF NOT EXISTS "(\w+)" (\w+)/g)].map((m) => [m[1], m[2]]);
const storeBody = PRISMA.match(/model Store \{([\s\S]*?)\n\}/)?.[1] ?? "";

describe("apply-telegram-3.sql is additive", () => {
  it("has no destructive or altering words", () => {
    const body = SQL.split("\n").filter((l) => !l.startsWith("--")).join("\n").toUpperCase();
    for (const word of ["DROP", "RENAME", "ALTER COLUMN", "NOT NULL", "DEFAULT", "TRUNCATE", "DELETE", "UPDATE "]) {
      expect(body, word).not.toContain(word);
    }
  });

  it("has exactly one ALTER line, adding columns to Store", () => {
    expect(alter).toHaveLength(1);
    expect(alter[0]).toMatch(/^ALTER TABLE "Store" ADD COLUMN IF NOT EXISTS/);
  });

  it("matches the Prisma Store model in both directions", () => {
    expect(sqlCols.map((c) => c[0]).sort()).toEqual(
      ["tgOwnerAlerts", "tgOwnerChatId", "tgOwnerLinkExp", "tgOwnerLinkHash", "tgOwnerLinkedAt"].sort(),
    );
    const types: Record<string, string> = { TEXT: "String?", JSONB: "Json?", TIMESTAMP: "DateTime?" };
    for (const [name, sqlType] of sqlCols) {
      expect(storeBody, name).toMatch(new RegExp(`\\n\\s+${name}\\s+${types[sqlType].replace("?", "\\?")}\\s*(\\n|$)`));
    }
    const prismaOwner = [...storeBody.matchAll(/\n\s+(tgOwner\w+)\s/g)].map((m) => m[1]).sort();
    expect(prismaOwner).toEqual(sqlCols.map((c) => c[0]).sort());
  });
});
