import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

// A customer on a paid Gituas AI plan has that plan on the workspace (Tenant.gituasPlan); the shops stay FREE in Store.plan. Code that
// read Store.plan by itself took paying customers for Free ones again and again. So only the files below may read it: everything else
// asks the one function that knows both.

const USE = `This reads a shop's plan directly, so a customer on a paid Gituas AI plan would be treated as Free. Use instead:
  - a limit, a feature gate or a label of one shop:  planInForce(store)  from src/lib/shop/tenant-plans.ts  (.name, .paid, .caps)
  - of the whole workspace:                          workspacePlan(tenantId)  from src/lib/shop/tenant-plans.ts
  - the AI plan is already loaded:                   planInForceFrom(store, aiPlan)  from src/lib/shop/plans.ts
  - the columns in a select:                         ...PLAN_SELECT  from src/lib/shop/plans.ts
  - finding shops with a paid plan:                  where: paidStoreWhere()  from src/lib/shop/plans.ts
Only code that sells, extends or ends the shop plan itself belongs on the list in tests/lint/store-plan.test.ts, with its reason.`;

/** A file, or a folder (ending in "/"), that may read the column, and why. */
const ALLOWED: Record<string, string> = {
  "src/lib/shop/plans.ts": "the one place that works out the plan in force",
  "src/lib/billing/": "sells, extends, reminds about and ends the shop plan itself",
  "src/app/app/billing/": "the screen that sells and renews the shop plan itself",
  "src/lib/shop/redeem.ts": "gives and takes back the test code, which is stored in the shop plan",
  "src/lib/shop/autopilot.ts": "being moved to the AI plan in a separate change of automatic posts (effectiveMode)",
  "src/lib/chat/verify/shop.ts": "its check of automatic posts is part of that same separate change",
};

/** The code without its comments (a comment may name the column). Strings with "//" in them (links) are kept. */
const code = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).replace(/(^|[\s;{}(,])\/\/.*$/gm, "$1");

const RULES: RegExp[] = [
  // store.plan, s.plan, shop?.plan, msg.store.plan
  /\b(?:\w*[sS]tore|\w*[sS]hop|s|st|g|group)\b[?!]?\.plan\b(?!\s*=[^=])/g,
  // select: { plan: true }
  /\bplan:\s*true\b/g,
  // const { plan } = store
  /\{[^{}]*\bplan\b[^{}]*\}\s*=\s*(?:await\s+)?[\w.]*[sS](?:tore|hop)\b/g,
  // where: { plan: { not: "FREE" } } and where: { tenantId, plan: "MAX" }
  /\bplan:\s*\{\s*(?:not|in|notIn|equals)\b/g,
  /\bwhere:\s*\{[^{}]*\bplan:/g,
];
/** In a file that queries shops, any name a row is given in a callback or a loop, or a query's result: rows.map((r) => r.plan). */
const ROW_NAMES = [
  /\b(\w+)\)?\s*=>[^;]{0,200}?\b\1[?!]?\.plan\b/g,
  /\bfor\s*\(\s*const\s+(\w+)\s+of\b[\s\S]{0,2000}?\b\1[?!]?\.plan\b/g,
  /\bconst\s+(\w+)\s*=\s*await\s+\w+\.store\.find[\s\S]{0,2000}?\b\1[?!]?\.plan\b/g,
];
const QUERIES_SHOPS = /\.store\s*\.\s*find/;

/** The lines of a source text that read a shop's plan directly. */
function directReads(src: string): number[] {
  const text = code(src);
  const rules = QUERIES_SHOPS.test(text) ? [...RULES, ...ROW_NAMES] : RULES;
  const lines = rules.flatMap((re) => [...text.matchAll(re)].map((m) => text.slice(0, m.index + m[0].length).split("\n").length));
  return [...new Set(lines)].sort((a, b) => a - b);
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) return path === "src/generated" ? [] : files(path);
    return /\.tsx?$/.test(e.name) ? [path] : [];
  });
}

const found = files("src").flatMap((f) => directReads(readFileSync(join(process.cwd(), f), "utf8")).map((line) => ({ file: f, line })));
const allows = (entry: string, file: string): boolean => (entry.endsWith("/") ? file.startsWith(entry) : file === entry);

describe("a shop's plan is read through planInForce", () => {
  it("is not read directly outside the list", () => {
    const offenders = found.filter(({ file }) => !Object.keys(ALLOWED).some((e) => allows(e, file))).map(({ file, line }) => `${file}:${line}`);
    expect(offenders, USE).toEqual([]);
  });

  it("has no entry on the list that is not needed any more", () => {
    const stale = Object.keys(ALLOWED).filter((e) => !found.some(({ file }) => allows(e, file)));
    expect(stale, "These no longer read the column: take them off the list.").toEqual([]);
  });

  it("sees the ways it can be read, and not the other plans", () => {
    for (const bad of [
      "const cap = dailyCap(store.plan as StorePlan, 1);",
      "if (msg.store.plan === 'FREE') return;",
      "stores.map((s) => LIMIT[s.plan]);",
      "await db.store.findFirst({ where: { id }, select: { id: true, plan: true } });",
      "const rows = await db.store.findMany({ where: { tenantId } });\nreturn rows.map((r) => r.plan);",
      "await db.store.findMany({ where: { plan: { not: 'FREE' } } });",
      "await db.store.count({ where: { tenantId, plan: 'MAX' } });",
      "const { id, plan } = store;",
      "for (const row of await db.store.findMany({ where: { tenantId } })) { if (row.plan === 'FREE') n++; }",
      "const mine = await db.store.findFirst({ where: { id } });\nif (mine?.plan === 'FREE') return;",
    ]) expect(directReads(bad), bad).not.toEqual([]);
    for (const fine of [
      "// store.plan is FREE for them",
      "const { name, caps } = await planInForce(store);",
      "spec.plan?.objective; ctx.plan.format; input.plan;",
      "await db.store.update({ where: { id }, data: { plan: 'UNLIMITED' } });",
      "await db.store.findMany({ where: paidStoreWhere(now), select: { id: true, ...PLAN_SELECT } });",
    ]) expect(directReads(fine), fine).toEqual([]);
  });
});
