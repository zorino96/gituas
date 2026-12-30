"use server";

import { db } from "@/lib/db";
import { dict, getLang } from "@/lib/i18n";
import { privateReplyCopy, type PrivateReplyCopy } from "@/lib/i18n/private-reply";
import { sendPrivateReply } from "@/lib/publishers/private-reply-send";
import { PRIVATE_REPLY_MAX_CHARS } from "@/lib/publishers/private-reply";
import type { Platform } from "@/lib/merchant/types";
import { can } from "@/lib/workspace/roles";
import { currentWorkspace } from "../data";

// The owner's on-demand private message to a commenter (one per person, within 7 days of the comment).
// Errors come back in plain words in the owner's language; the sending rules live in
// src/lib/publishers/private-reply-send.ts (shared with MCP).

type Result = { ok: true } | { ok: false; error: string };

/** Sends one private message to the person who wrote the comment, as the account the owner is looking at. */
export async function privateReplyAction(platform: Platform, commentId: string, text: string, accountId?: string): Promise<Result> {
  const lang = await getLang();
  const t = dict(lang);
  const copy = privateReplyCopy(lang);
  const ws = await currentWorkspace();
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (!can(ws.role, "engage")) return { ok: false, error: t.common.notAllowed };

  const max = PRIVATE_REPLY_MAX_CHARS[platform === "IG" ? "IG" : "FB"];
  if (text.trim() && [...text.trim()].length > max) return { ok: false, error: copy.tooLong(max) };

  const r = await sendPrivateReply({ tenantId: ws.id, platform: platform === "IG" ? "IG" : "FB", commentId, text, accountId });
  if (!r.ok) return { ok: false, error: plainError(r.reason, copy, max) };

  await db.auditLog.create({
    data: {
      tenantId: ws.id,
      actor: "USER",
      action: "app.comment_private_reply",
      reasoning: `Sent a private message to the commenter of ${platform} comment ${commentId}.`,
      metadata: { platform, commentId },
    },
  });
  return { ok: true };
}

function plainError(reason: "no_comment" | "empty" | "too_long" | "both" | "image_on_instagram" | "bad_image_url" | "duplicate" | "window" | "reconnect" | "unreachable" | "refused" | "other", copy: PrivateReplyCopy, max: number): string {
  if (reason === "empty") return copy.empty;
  if (reason === "too_long") return copy.tooLong(max);
  if (reason === "duplicate") return copy.duplicate;
  if (reason === "window") return copy.window;
  if (reason === "reconnect") return copy.reconnect;
  if (reason === "unreachable") return copy.unreachable;
  if (reason === "refused") return copy.refused;
  return copy.failed;
}
