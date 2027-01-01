import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { deploymentsOf, deployState, errorLines, expectedSchema, gitProblem, jsonIn, missingIn, overlapMs, parseArgs, rollbackSteps } from "../../scripts/ship.mjs";

const SHA = "a".repeat(40);

describe("the flags of npm run ship", () => {
  it("reads --check and --no-golden with its reason", () => {
    expect(parseArgs([])).toMatchObject({ check: false, golden: true });
    expect(parseArgs(["--check"])).toMatchObject({ check: true, golden: true });
    expect(parseArgs(["--no-golden", "no model key here"])).toMatchObject({ golden: false, reason: "no model key here" });
    expect(parseArgs(["--no-golden=no model key here", "--check"])).toMatchObject({ check: true, golden: false, reason: "no model key here" });
  });
  it("still checks only when PowerShell swallowed the two dashes and npm kept the flag", () => {
    expect(parseArgs([], { npm_config_check: "true" })).toMatchObject({ check: true });
    expect(parseArgs(["no model key"], { npm_config_golden: "" })).toMatchObject({ golden: false, reason: "no model key" });
  });
  it("stops on a missing reason and on anything unknown", () => {
    expect(parseArgs(["--no-golden"]).error).toContain("reason");
    expect(parseArgs(["--no-golden", "--check"]).error).toContain("reason");
    expect(parseArgs(["--chek"]).error).toContain("--chek");
    // npm run ship --chek: npm keeps it, and nothing of it is in argv.
    expect(parseArgs([], { npm_config_chek: "true", npm_config_cache: "x" }).error).toContain("--chek");
    expect(parseArgs([], { npm_config_cache: "x", npm_config_user_agent: "npm" }).error).toBeUndefined();
  });
  it("takes --dry-run for a check", () => {
    expect(parseArgs(["--dry-run"])).toMatchObject({ check: true });
    expect(parseArgs([], { npm_config_dry_run: "true" })).toMatchObject({ check: true });
  });
  it("lets nothing of the reason reach the shell as a command", () => {
    expect(parseArgs(["--no-golden", 'x" && del $(a) `b` %PATH%']).reason).not.toMatch(/["&$`%()|<>\\]/);
  });
});

describe("the tree", () => {
  const ok = { branch: "master", dirty: "", head: SHA, remote: SHA };
  it("is deployed only clean, on master and pushed", () => {
    expect(gitProblem(ok)).toBeNull();
    expect(gitProblem({ ...ok, branch: "feature" })).toContain("master");
    expect(gitProblem({ ...ok, dirty: " M a.ts" })).toContain("not committed");
    expect(gitProblem({ ...ok, remote: "b".repeat(40) })).toContain("push");
  });
});

describe("the schema comparison", () => {
  const text = `
enum Plan {
  FREE
  /// a note
  PRO
}

/// A shop.
model Shop {
  id    String @id
  // not this
  price Int    @default(0) @map("credits")
  plan  Plan   @default(FREE)
  tags  String[]
  owner User?  @relation(fields: [ownerId], references: [id])
  ownerId String?

  @@index([plan])
}

model User {
  id    String @id
  shops Shop[]

  @@map("users")
}
`;
  it("expects real columns under their database names and leaves relations out", () => {
    expect(expectedSchema(text)).toEqual({ tables: { Shop: ["id", "credits", "plan", "tags", "ownerId"], users: ["id"] }, enums: { Plan: ["FREE", "PRO"] } });
  });
  it("names a missing table, column or enum value, and does not mind extras", () => {
    const columns = [["Shop", "id"], ["Shop", "credits"], ["Shop", "plan"], ["Shop", "tags"], ["Shop", "old"], ["Other", "id"]];
    expect(missingIn(expectedSchema(text), { columns, labels: [["Plan", "FREE"], ["Plan", "OLD"]] })).toEqual(["Shop.ownerId", "users", "Plan: PRO"]);
  });
  it("understands the project's own schema", () => {
    const { tables, enums } = expectedSchema(readFileSync("prisma/schema.prisma", "utf8"));
    const source = readFileSync("prisma/schema.prisma", "utf8");
    expect(Object.keys(tables)).toHaveLength(source.match(/^model /gm)!.length);
    expect(Object.keys(enums)).toHaveLength(source.match(/^enum /gm)!.length);
    expect(tables.Store).toEqual(expect.arrayContaining(["commentRepliesOff", "fbPageId", "plan", "aiNotice"]));
    for (const relation of ["tenant", "products", "shopRules", "waContacts"]) expect(tables.Store).not.toContain(relation);
    expect(enums.OAuthProvider).toContain("TIKTOK_ADS");
    expect(Object.values(tables).flat().every((c) => /^\w+$/.test(String(c)))).toBe(true);
  });
});

describe("Railway's answers", () => {
  it("finds the JSON after a notice and the commit in our own message, newest first", () => {
    const list = deploymentsOf(
      jsonIn(`A new version is available\n${JSON.stringify([{ id: "old", status: "SUCCESS", createdAt: "2026-12-13T10:00:00Z", meta: { cliMessage: `ship ${SHA}` } }, { id: "new", status: "BUILDING", createdAt: "2026-12-14T10:00:00Z" }])}`),
    );
    expect(list.map((d) => [d.id, d.status, d.sha])).toEqual([["new", "BUILDING", null], ["old", "SUCCESS", SHA]]);
  });
  it("waits while it builds, and knows up from down", () => {
    expect(["INITIALIZING", "BUILDING", "DEPLOYING", "QUEUED"].map(deployState)).toEqual(["wait", "wait", "wait", "wait"]);
    expect(["SUCCESS", "FAILED", "CRASHED"].map(deployState)).toEqual(["up", "down", "down"]);
  });
  it("waits for the version before to leave, as long as railway.json keeps it", () => {
    expect(overlapMs(readFileSync("railway.json", "utf8"))).toBe(60_000);
    expect(overlapMs('{"deploy":{}}')).toBe(0);
  });
  it("counts error lines by their tag and never repeats their text", () => {
    const logs = [
      { level: "error", message: "[chat] turn failed: somebody's words" },
      { level: "error", message: "[chat] tool failed" },
      { level: "info", message: "ready" },
      { level: "error", message: "a secret" },
    ];
    const r = errorLines([...logs.map((l) => JSON.stringify(l)), "not json"].join("\n"));
    expect(r).toEqual({ n: 3, tags: { "[chat]": 2, "(no tag)": 1 } });
  });
  it("takes one error with its stack for one error, not for a burst", () => {
    const printed = ["[mailer] send failed Error: no", ...Array.from({ length: 12 }, () => "    at send (/app/x.js:1:1)"), "at again (/app/y.js:1:1)", "  code: 'X'", "}"];
    expect(errorLines(printed.map((message) => JSON.stringify({ level: "error", message })).join("\n"))).toEqual({ n: 1, tags: { "[mailer]": 1 } });
  });
  it("does not take an old open tab or a library's notice for an error of the new version", () => {
    const noise = [
      'Error: Failed to find Server Action "40320b". This request might be from an older or newer deployment. ',
      "Read more: https://nextjs.org/docs/messages/failed-to-find-server-action",
      "    at by (/app/.next/server/chunks/x.js:1:45271)",
      "responseMode: 'json' drops mid-call notifications. subscriptions/listen streams are always served over SSE regardless",
      "npm warn config production Use `--omit=dev` instead.",
    ];
    const real = ["Error: connect ECONNREFUSED", "[billing] Wayl link failed: Failed to find Server Action"];
    expect(errorLines([...noise, ...noise, ...real].map((message) => JSON.stringify({ level: "error", message })).join("\n"))).toEqual({ n: 2, tags: { "(no tag)": 1, "[billing]": 1 } });
  });
  it("prints the exact way back", () => {
    const text = rollbackSteps({ id: "dep-1", sha: SHA });
    expect(text).toContain("dep-1");
    expect(text).toContain(`git worktree add ../gituas-rollback-aaaaaaa ${SHA}`);
    // Windows PowerShell 5.1 does not know it.
    expect(text).not.toContain("&&");
    expect(rollbackSteps(null)).toContain("the last one that worked");
  });
});
