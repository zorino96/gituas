"use server";

// Pause and Resume of a standing rule from "Your AI app". Both run the chat's own tool (card, then execute), so a rule is checked
// here exactly as it is in the chat; the lines of the card are what the person reads before a rule runs again.

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { aiAppWords } from "@/lib/i18n/ai-app-words";
import { RULE_WRITE_TOOLS } from "@/lib/chat/tools/writes-rules";
import type { CardLine, ToolCtx } from "@/lib/chat/types";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "../data";

export type RuleCheck = { ok: true; lines: CardLine[] } | { ok: false; error: string };
export type RuleDone = { ok: true } | { ok: false; error: string };

/** The chat's tool and the context to run it in, or null for someone who may not. */
async function ruleTool(name: "pause_rule" | "resume_rule") {
  const [ws, session, lang] = await Promise.all([currentWorkspace(), auth(), getLang()]);
  const tool = RULE_WRITE_TOOLS.find((t) => t.name === name);
  const userId = session?.user?.id;
  if (!ws || !userId || !tool || ws.kind !== "MERCHANT" || !can(ws.role, tool.permission)) return { tool: null, ctx: null, w: aiAppWords(lang) };
  const ctx: ToolCtx = { tenantId: ws.id, userId, role: ws.role, kind: "shop", lang, threadId: "", attachments: [], review: true, deadline: Date.now() + 50_000 };
  return { tool, ctx, w: aiAppWords(lang) };
}

/** The activity log keeps who switched a rule from this page, as the chat keeps its own runs. A failed write changes nothing. */
async function record(ctx: ToolCtx, name: "pause_rule" | "resume_rule", ruleId: string): Promise<void> {
  const data = { tenantId: ctx.tenantId, userId: ctx.userId, actor: "USER" as const, action: `app.${name}`, reasoning: `${name} from Your AI app.`, metadata: { ruleId, userId: ctx.userId } };
  try {
    await db.auditLog.create({ data });
  } catch (e) {
    console.error("[ai-app] rule log:", e instanceof Error ? e.name : "unknown error");
  }
}

/** What switching the rule on again would do. Nothing is changed. */
export async function checkResumeRuleAction(id: string): Promise<RuleCheck> {
  const { tool, ctx, w } = await ruleTool("resume_rule");
  if (!tool || !ctx) return { ok: false, error: w.failed };
  try {
    const card = await tool.card(ctx, tool.schema.parse({ rule: id }));
    return { ok: true, lines: card.lines };
  } catch {
    return { ok: false, error: w.ruleRefused };
  }
}

async function run(name: "pause_rule" | "resume_rule", id: string): Promise<RuleDone> {
  const { tool, ctx, w } = await ruleTool(name);
  if (!tool || !ctx) return { ok: false, error: w.failed };
  try {
    const args = tool.schema.parse({ rule: id });
    await tool.card(ctx, args);
    const done = await tool.execute(ctx, args);
    if (!done.ok) return { ok: false, error: done.text };
    await record(ctx, name, args.rule);
    revalidatePath("/app/mcp");
    return { ok: true };
  } catch {
    return { ok: false, error: name === "resume_rule" ? w.ruleRefused : w.failed };
  }
}

export async function pauseRuleAction(id: string): Promise<RuleDone> {
  return run("pause_rule", id);
}

export async function resumeRuleAction(id: string): Promise<RuleDone> {
  return run("resume_rule", id);
}
