import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { CHROME } from "@/lib/site/chrome";

const toolNames = (): string[] =>
  ["reads", "writes", "links"].flatMap((f) => [...readFileSync(`src/lib/mcp/tools/${f}.ts`, "utf8").matchAll(/^ *name: "([a-z_]+)",/gm)].map((m) => m[1]).filter(Boolean));

describe("Connect your AI page and docs", () => {
  it("lists every MCP tool in the page (3 languages) and in the skill doc", () => {
    const skill = readFileSync("docs/mcp/GITUAS-SKILL.md", "utf8");
    expect(toolNames()).toHaveLength(14);
    for (const name of toolNames()) {
      expect(skill).toContain(`\`${name}\``);
      for (const l of ["en", "ku", "ar"] as const) expect(CHROME[l].connectAi.tools.map((x) => x.name)).toContain(name);
    }
  });
  it("has the same shape in all three languages", () => {
    const n = (l: "en" | "ku" | "ar") => [CHROME[l].connectAi.clients.length, CHROME[l].connectAi.perms.length, CHROME[l].connectAi.rules.length, CHROME[l].connectAi.cannot.length];
    expect(n("ku")).toEqual(n("en"));
    expect(n("ar")).toEqual(n("en"));
  });
  it("contains no real-looking secrets", () => {
    for (const f of ["docs/mcp/GITUAS-SKILL.md", "docs/mcp/SETUP.md"]) expect(readFileSync(f, "utf8")).not.toMatch(/\bg[ak][tk]?_[A-Za-z0-9]{16,}/);
  });
});
