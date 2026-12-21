import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// A later edit that adds a customer's name, slug, owner or phone to the stats queries must fail here.
const SRC = fs.readFileSync(path.join(process.cwd(), "src", "lib", "partners", "stats.ts"), "utf8");
const code = SRC.split("\n").filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*") && !l.trim().startsWith("/**")).join("\n");

const selects = (model: string) => [...code.matchAll(new RegExp(`db\\.${model}\\.findMany\\(\\{[\\s\\S]*?select:\\s*\\{([^}]*)\\}`, "g"))].map((m) => m[1].split(",").map((s) => s.trim().split(":")[0].trim()).filter(Boolean).sort());

describe("partner stats select only what the plan allows", () => {
  it("tenant: id, referredAt (and referredByPartnerId for the owner overview)", () => {
    const found = selects("tenant");
    expect(found.length).toBe(2);
    for (const s of found) for (const f of s) expect(["id", "referredAt", "referredByPartnerId"], f).toContain(f);
  });

  it("invoice: only the payment fields", () => {
    expect(code).toContain(`const INVOICE_SELECT = { tenantId: true, product: true, plan: true, amountIqd: true, paidAt: true, createdAt: true } as const;`);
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
