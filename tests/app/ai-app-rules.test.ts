import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Pause and Resume on "Your AI app" are the chat's own tools: the same checks, the same refusals, and only for those who may.

const who = vi.hoisted(() => ({ role: "OWNER", kind: "MERCHANT" }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => ({ id: "t1", role: who.role, kind: who.kind }), loadConnections: async () => ({}) }));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "u1" } }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/i18n", () => ({ getLang: async () => "en" }));
const log = vi.hoisted(() => ({ create: vi.fn(async (_a: unknown) => ({})) }));
vi.mock("@/lib/db", () => ({ db: { auditLog: log } }));
const tools = vi.hoisted(() => {
  const make = (name: string) => ({
    name,
    permission: "configure",
    schema: { parse: (x: unknown) => x },
    card: vi.fn(async (_ctx: unknown, _args: unknown) => ({ title: "t", lines: [{ label: "Sends", value: "hello" }] })),
    execute: vi.fn(async (_ctx: unknown, _args: unknown) => ({ ok: true, text: "done" })),
  });
  return { pause: make("pause_rule"), resume: make("resume_rule") };
});
vi.mock("@/lib/chat/tools/writes-rules", () => ({ RULE_WRITE_TOOLS: [tools.pause, tools.resume] }));

import { checkResumeRuleAction, pauseRuleAction, resumeRuleAction } from "@/app/app/mcp/actions";
import { AI_APP_WORDS } from "@/lib/i18n/ai-app-words";

const w = AI_APP_WORDS.en;

beforeEach(() => {
  vi.clearAllMocks();
  who.role = "OWNER";
  who.kind = "MERCHANT";
});
afterEach(() => vi.restoreAllMocks());

describe("Resume", () => {
  it("first shows the card of the chat tool, changing nothing", async () => {
    expect(await checkResumeRuleAction("r1")).toEqual({ ok: true, lines: [{ label: "Sends", value: "hello" }] });
    expect(tools.resume.card).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en" }), { rule: "r1" });
    expect(tools.resume.execute).not.toHaveBeenCalled();
  });

  it("then checks again and switches on", async () => {
    expect(await resumeRuleAction("r1")).toEqual({ ok: true });
    expect(tools.resume.card).toHaveBeenCalledTimes(1);
    expect(tools.resume.execute).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "t1" }), { rule: "r1" });
  });

  it("does not switch on what the tool refuses", async () => {
    tools.resume.card.mockRejectedValueOnce(new Error("cannot be switched on"));
    expect(await resumeRuleAction("r1")).toEqual({ ok: false, error: w.ruleRefused });
    expect(tools.resume.execute).not.toHaveBeenCalled();
    tools.resume.card.mockRejectedValueOnce(new Error("no"));
    expect(await checkResumeRuleAction("r1")).toEqual({ ok: false, error: w.ruleRefused });
  });

  it("writes who switched it into the activity log, only when it was switched, and a failed write changes nothing", async () => {
    await resumeRuleAction("r1");
    await pauseRuleAction("r1");
    expect(log.create.mock.calls.map((c) => c[0])).toMatchObject([
      { data: { tenantId: "t1", userId: "u1", action: "app.resume_rule", metadata: { ruleId: "r1" } } },
      { data: { action: "app.pause_rule" } },
    ]);
    log.create.mockClear();
    tools.resume.execute.mockResolvedValueOnce({ ok: false, text: "no" });
    await resumeRuleAction("r1");
    expect(log.create).not.toHaveBeenCalled();
    vi.spyOn(console, "error").mockImplementation(() => {});
    log.create.mockRejectedValueOnce(new Error("down"));
    expect(await pauseRuleAction("r1")).toEqual({ ok: true });
  });

  it("says what the tool said when it could not", async () => {
    tools.resume.execute.mockResolvedValueOnce({ ok: false, text: "Another rule does this." });
    expect(await resumeRuleAction("r1")).toEqual({ ok: false, error: "Another rule does this." });
  });
});

describe("who may", () => {
  it("lets an owner or admin pause, and nobody else do anything", async () => {
    who.role = "ADMIN";
    expect(await pauseRuleAction("r1")).toEqual({ ok: true });
    vi.clearAllMocks();
    for (const [role, kind] of [["MEMBER", "MERCHANT"], ["EDITOR", "MERCHANT"], ["OWNER", "NEWSROOM"]]) {
      who.role = role;
      who.kind = kind;
      for (const r of [await pauseRuleAction("r1"), await resumeRuleAction("r1"), await checkResumeRuleAction("r1")]) expect(r.ok, `${role} ${kind}`).toBe(false);
    }
    expect(tools.pause.card).not.toHaveBeenCalled();
    expect(tools.resume.card).not.toHaveBeenCalled();
    expect(tools.resume.execute).not.toHaveBeenCalled();
  });
});
