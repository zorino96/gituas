import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// A later edit that adds a customer's name, slug, owner or phone to the stats queries must fail here.
const SRC = fs.readFileSync(path.join(process.cwd(), "src", "lib", "partners", "stats.ts"), "utf8");
const code = SRC.split("\n").filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*") && !l.trim().startsWith("/**")).join("\n");

const selects = (model: string) => [...code.matchAll(new RegExp(`db\\.${model}\\.findMany\\(\\{[\\s\\S]*?select:\\s*\\{([^}]*)\\}`, "g"))].map((m) => m[1].split(",").map((s) => s.trim().split(":")[0].trim()).filter(Boolean).sort());

describe("partner stats select only what the plan allows", () => {
  it("tenant: id, referredAt, referralSeq (and referredByPartnerId for the owner overview)", () => {
    const found = selects("tenant");
    expect(found.length).toBe(2);
    for (const s of found) for (const f of s) expect(["id", "referredAt", "referredByPartnerId", "referralSeq"], f).toContain(f);
  });

  it("invoice: only the payment fields", () => {
    expect(code).toContain(`const INVOICE_FIELDS = ["tenantId", "product", "plan", "amountIqd", "paidAt", "createdAt"] as const;`);
    expect(code).toContain(`const PAID_LIVE = { status: "PAID", env: "live" } as const;`);
    expect(code).not.toMatch(/webhookSecret|waylLinkId|url:|storeId/);
  });

  it("never reads tenant-owned personal data", () => {
    for (const word of ["slug", "ownerId", "owner:", "include:", "phone", "whatsappNumber", "memberships", "stores", "telegramChatId", "name: true"]) {
      // "name: true" is allowed only on the partner table (the owner overview), never on tenant
      if (word === "name: true") {
        expect(selects("tenant").flat()).not.toContain("name");
        continue;
      }
      expect(code, word).not.toContain(word);
    }
  });
});

// The commission reads (earnings.ts) keep to the same rule: payment fields, the partner's numbers and usage counters, never a customer's details.
const EARN = fs.readFileSync(path.join(process.cwd(), "src", "lib", "partners", "earnings.ts"), "utf8");
const earnCode = EARN.split("\n").filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*") && !l.trim().startsWith("/**")).join("\n");

describe("partner earnings select only what the plan allows", () => {
  it("tenant: only the numbering fields", () => {
    const found = [...earnCode.matchAll(/db\.tenant\.findMany\(\{[\s\S]*?select:\s*\{([^}]*)\}/g)].map((m) => m[1].split(",").map((s) => s.trim().split(":")[0].trim()).filter(Boolean).sort());
    expect(found).toEqual([["id", "referralSeq", "referredAt", "referredByPartnerId"]]);
  });

  it("invoice: only the payment fields", () => {
    expect(earnCode).toContain(`const INVOICE_FIELDS = ["id", "tenantId", "product", "plan", "amountIqd", "paidAt"] as const;`);
    expect(earnCode).toContain(`const PAID_LIVE = { status: "PAID", env: "live" } as const;`);
    expect(earnCode).not.toMatch(/webhookSecret|waylLinkId|url:|storeId/);
  });

  it("never reads tenant-owned personal data", () => {
    for (const word of ["slug", "ownerId", "owner:", "include:", "phone", "whatsappNumber", "memberships", "stores", "telegramChatId", "name: true", "email"]) expect(earnCode, word).not.toContain(word);
  });
});
