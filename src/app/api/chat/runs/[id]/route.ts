import { NextResponse } from "next/server";
import { z } from "zod";

import { withChatAccounts } from "@/lib/chat/accounts";
import { decideRun } from "@/lib/chat/confirm";
import { indexTools, toolsFor } from "@/lib/chat/registry";
import { actorFromSession } from "@/lib/chat/session";
import { errorText } from "@/lib/chat/text";
import { telegramToolTier } from "@/lib/chat/telegram-gate";
import { ALL_TOOLS } from "@/lib/chat/tools";
import type { RunDecisionResponse } from "@/lib/chat/types";
import { withZone } from "@/lib/zone-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A picture takes up to a minute: the card's own request gets the platform's full limit.
export const maxDuration = 60;

const Body = z.object({ action: z.enum(["confirm", "cancel"]), workspaceId: z.string().min(1).max(60), review: z.boolean().optional(), model: z.string().min(1).max(80).optional(), always: z.boolean().optional() });

/** The person presses Confirm or Cancel on a card. What runs is what the server holds for that run, never what the browser sends. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse<RunDecisionResponse>> {
  const who = await actorFromSession();
  if (!who.ok) return NextResponse.json({ ok: false, code: who.code, message: errorText(who.code, who.lang) });
  const { actor } = who;
  if (!req.headers.get("content-type")?.includes("application/json")) return NextResponse.json({ ok: false, code: "badrequest", message: errorText("badrequest", actor.lang) });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, code: "badrequest", message: errorText("badrequest", actor.lang) });
  if (parsed.data.workspaceId !== actor.tenantId) return NextResponse.json({ ok: false, code: "workspace", message: errorText("workspace", actor.lang) });
  const { id } = await ctx.params;
  const telegram = await telegramToolTier(actor.tenantId);
  // A card runs as the accounts the person chose in the chat, like the turn that proposed it.
  const result = await withZone(actor.zone, () => withChatAccounts(actor.tenantId, actor.kind, () =>
    decideRun({
      runId: id,
      action: parsed.data.action,
      actor,
      tools: indexTools(toolsFor(ALL_TOOLS, actor.kind, actor.role, { telegram })),
      review: parsed.data.review !== false,
      deadline: Date.now() + 57_000,
      model: parsed.data.model,
      always: parsed.data.always,
    }),
  ));
  return NextResponse.json(result);
}
