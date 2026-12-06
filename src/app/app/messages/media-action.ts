"use server";

import { db } from "@/lib/db";
import { dict, getLang } from "@/lib/i18n";
import { dmMediaCopy, dmMediaError } from "@/lib/i18n/dm-media";
import type { Platform } from "@/lib/merchant/types";
import { can } from "@/lib/newsroom/roles";
import { sendDmMedia } from "@/lib/shop/dm-media-send";
import { currentWorkspace } from "../data";

// The owner's picture or video in a DM (Instagram and Messenger). The sending rules live in src/lib/shop/dm-media-send.ts
// (shared with MCP). Errors come back in plain words in the owner's language.

type Result = { ok: true } | { ok: false; error: string };

/** Sends one file that this workspace already uploaded (`url` from the app's upload) to one person, as the account the owner is looking at. */
export async function sendMessageMediaAction(platform: Platform, recipientId: string, url: string, accountId?: string): Promise<Result> {
  const lang = await getLang();
  const t = dict(lang);
  const copy = dmMediaCopy(lang);
  const ws = await currentWorkspace();
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (!can(ws.role, "engage")) return { ok: false, error: t.nr.team.roles.notAllowed };
  if (platform !== "IG" && platform !== "FB") return { ok: false, error: copy.failed };

  const r = await sendDmMedia({ tenantId: ws.id, platform, recipientId, url, accountId });
  if (!r.ok) return { ok: false, error: dmMediaError(r.reason, copy, t.errors.window24h, r.maxMb) };

  await db.auditLog.create({
    data: {
      tenantId: ws.id,
      actor: "USER",
      action: "app.dm_send_media",
      reasoning: `Sent a ${platform} ${r.kind} to ${recipientId}.`,
      metadata: { platform, recipientId, kind: r.kind },
    },
  });
  return { ok: true };
}
