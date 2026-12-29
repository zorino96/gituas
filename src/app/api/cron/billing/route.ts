import { cronAuthorized } from "@/lib/cron-auth";
import { NextResponse } from "next/server";

import { maybeRunNewestBest } from "@/lib/ai/newest-best/run";
import { db } from "@/lib/db";
import { sweepAiRoom } from "@/lib/billing/ai-room";
import { expireOverdue } from "@/lib/billing/invoices";
import { runReminders } from "@/lib/billing/reminders-run";
import { pruneChats } from "@/lib/chat/store";
import { freezePartnerEarnings } from "@/lib/partners/earnings-run";
import { partnersEnabled } from "@/lib/partners/flag";
import { pruneMcp } from "@/lib/mcp/cleanup";
import { noteFault } from "@/lib/ops/fault-words";
import { pruneInvites } from "@/lib/workspace/team";
import { refreshStaleAudiences } from "@/lib/orders/ai-audience";
import { igUpkeep } from "@/lib/publishers/ig-upkeep";
import { tiktokUpkeep } from "@/lib/publishers/tiktok-upkeep";
import { youtubeUpkeep } from "@/lib/publishers/youtube-upkeep";
import { pruneRuleRuns } from "@/lib/shop/rules/db";
import { endLapsedCodes } from "@/lib/shop/redeem";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The daily housekeeping run: renewal reminders (ML-5), overdue invoices, then the YouTube data rules (III.E.4). */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  // Renewal reminders go first: a plan that ends tomorrow is still running now, and a failure here never stops the day's work.
  const reminders = await runReminders().catch((e) => ({ error: e instanceof Error ? e.message.slice(0, 160) : "failed" }));
  if ("error" in reminders && reminders.error) noteFault("cron", "renewal reminders");
  // A shop whose test codes were all revoked or expired drops back to Free, the way a lapsed plan does.
  const codesEnded = await endLapsedCodes().catch((e) => (noteFault("cron", "test codes"), { error: e instanceof Error ? e.message.slice(0, 160) : "failed" }));
  const billing = await expireOverdue();
  // After the lapsed plans are dropped: owners whose AI is nearly used up or used up and were not told after a message.
  const aiRoom = await sweepAiRoom().catch((e) => (noteFault("cron", "ai room"), { error: e instanceof Error ? e.message.slice(0, 160) : "failed" }));
  // Telegram owner alerts (PLAN-3): plan reminders to the owner's own chat, then the dedupe rows' prune. Flag off: one string compare.
  if (process.env.TELEGRAM_OWNER_ALERTS === "1") void import("@/lib/telegram/owner-alerts-hooks").then((m) => m.runOwnerAlertsDaily(new Date())).catch(() => {});
  const youtube = await youtubeUpkeep().catch((e) => (noteFault("cron", "youtube upkeep"), { error: e instanceof Error ? e.message : "failed" }));
  const igRefreshed = await igUpkeep().catch(() => (noteFault("cron", "instagram upkeep"), null));
  const tiktok = await tiktokUpkeep().catch(() => (noteFault("cron", "tiktok upkeep"), null));
  const audiences = await refreshStaleAudiences().catch(() => (noteFault("cron", "audiences"), -1));
  const chats = await pruneChats().catch(() => (noteFault("cron", "chat cleanup"), null));
  // The owner rules' log keeps 90 days (a deleted rule's log included).
  const ruleRunsPruned = await pruneRuleRuns().catch(() => (noteFault("cron", "rule log cleanup"), -1));
  // Expired one-time codes and links of the MCP server.
  const mcp = await pruneMcp().catch(() => (noteFault("cron", "mcp cleanup"), null));
  // Team invites that ended more than 30 days ago.
  const invitesPruned = await pruneInvites().catch(() => (noteFault("cron", "invite cleanup"), -1));
  // OAuth connect states are used within minutes; a day-old one is a dead link.
  const statePurged = await db.oAuthState
    .deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 24 * 3_600_000) } } })
    .then((r) => r.count)
    .catch(() => (noteFault("cron", "state cleanup"), -1));
  // Partners: freeze what ended periods earned (flag off: nothing runs; never throws, never blocks the rest). At most 500 sales a run, and this
  // call waits for it at most 20 s (the run itself carries on; what it did not store is picked up by the next run).
  const partners = partnersEnabled()
    ? await Promise.race([
        freezePartnerEarnings().catch(() => (noteFault("cron", "partner earnings"), null)),
        new Promise<string>((res) => setTimeout(() => res("still-running"), 20_000)),
      ])
    : null;
  // "Newest and best": the OpenRouter model scan, last so a slow model list can never delay the housekeeping above. It gates itself (a run
  // every 14 days at most) and never throws, so the clock needs no change; this call waits for it at most 25 s (the run itself carries on).
  const newestBest = await Promise.race([
    maybeRunNewestBest().then((r) => (r ? r.status : null)),
    new Promise<string>((res) => setTimeout(() => res("still-running"), 25_000)),
  ]).catch(() => null);
  return NextResponse.json({ billing, codesEnded, partners, newestBest, reminders, aiRoom, youtube, igRefreshed, tiktok, audiences, chats, ruleRunsPruned, mcp, invitesPruned, statePurged });
}
