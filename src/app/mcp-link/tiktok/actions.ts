"use server";

import { auth } from "@/auth";
import { publishAction, tiktokContextAction, tiktokStatusAction, type TikTokContext } from "@/app/app/actions";
import { loadAccountLists } from "@/app/app/data";
import { db } from "@/lib/db";
import { withActor } from "@/lib/mcp/actor";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { consumeLink, peekLink, type LinkInfo } from "@/lib/mcp/links";
import { readTikTokLink } from "@/lib/mcp/tiktok-link";
import { CAPTION_LIMITS } from "@/lib/merchant/caption";
import { tiktokProblems } from "@/lib/merchant/tiktok-rules";
import { can } from "@/lib/workspace/roles";

// The page behind a "tiktok" personal link. Every action here proves the same three things first: the signed-in person is the one the
// link was made for, they still belong to that workspace with the right to post, and the link is the workspace's own. Then the same
// server publish path as the publish screen runs, as that person in that workspace (withActor). Nothing is posted without the
// person's own call from this page, and the link is used up before the post is sent, so it can never post twice.

export interface TikTokChoices {
  privacy: string | null;
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  commercial: boolean;
  yourBrand: boolean;
  branded: boolean;
}

type Who = { ok: true; userId: string; link: LinkInfo } | { ok: false };

/** The person, the workspace and the link, or nothing. Does not use the link up. */
async function who(token: string): Promise<Who> {
  if (!mcpEnabled()) return { ok: false };
  const userId = (await auth())?.user?.id;
  if (!userId) return { ok: false };
  const seen = await peekLink(token, "tiktok", { userId });
  if (!seen.ok || !mcpTenantAllowed(seen.link.tenantId)) return { ok: false };
  const m = await db.membership.findFirst({ where: { userId, tenantId: seen.link.tenantId }, select: { role: true, tenant: { select: { kind: true } } } });
  if (!m || m.tenant.kind !== "MERCHANT" || !can(m.role, "publish") || !can(m.role, "configure")) return { ok: false };
  return { ok: true, userId, link: seen.link };
}

/** TikTok's own creator_info for one of this workspace's TikTok accounts (nickname, picture, privacy options, which switches are allowed). */
export async function tiktokLinkContextAction(token: string, accountId?: string): Promise<{ ok: true; ctx: TikTokContext } | { ok: false; error: string }> {
  const w = await who(token);
  if (!w.ok) return { ok: false, error: "invalid" };
  return withActor({ userId: w.userId, tenantId: w.link.tenantId }, () => tiktokContextAction(typeof accountId === "string" && accountId ? accountId : undefined));
}

export type TikTokLinkResult =
  | { ok: true; tenantId: string; publishId?: string; accountId?: string }
  | { ok: false; error: string; /** The link was used up, so the person needs a new one. */ used: boolean };

/** Posts what the person confirmed on the page. Checks TikTok's rules first (the link stays valid if they are not met). */
export async function tiktokLinkPostAction(token: string, input: { caption: string; durationSec?: number; tiktok: TikTokChoices; /** The chosen TikTok account; needed when there are several. */ accountId?: string }): Promise<TikTokLinkResult> {
  const w = await who(token);
  if (!w.ok) return { ok: false, error: "invalid", used: false };
  const prepared = readTikTokLink(w.link);
  if (!prepared) return { ok: false, error: "invalid", used: false };
  const media = prepared.media;
  const caption = typeof input.caption === "string" ? input.caption.trim() : "";
  if ([...caption].length > CAPTION_LIMITS.TT) return { ok: false, error: "caption", used: false };
  const tt = input.tiktok;
  if (!tt || typeof tt !== "object") return { ok: false, error: "invalid", used: false };
  const durationSec = media.type === "VIDEO" && typeof input.durationSec === "number" && Number.isFinite(input.durationSec) && input.durationSec > 0 ? input.durationSec : undefined;
  const actor = { userId: w.userId, tenantId: w.link.tenantId };

  // With several TikTok accounts the person says which one. Checked before the link is used up, so a missing or foreign account
  // leaves it valid.
  const accountId = typeof input.accountId === "string" && input.accountId ? input.accountId : undefined;
  const accounts = (await loadAccountLists(w.link.tenantId)).TIKTOK;
  if (accountId ? !accounts.some((a) => a.id === accountId) : accounts.length > 1) return { ok: false, error: "account", used: false };

  const info = await withActor(actor, () => tiktokContextAction(accountId));
  if (!info.ok) return { ok: false, error: info.error, used: false };
  const problems = tiktokProblems(
    { privacy: typeof tt.privacy === "string" ? tt.privacy : null, commercial: !!tt.commercial, yourBrand: !!tt.yourBrand, branded: !!tt.branded, durationSec },
    { privacyOptions: info.ctx.privacyOptions, maxDurationSec: info.ctx.maxDurationSec },
  );
  if (problems.length) return { ok: false, error: problems.join(","), used: false };

  // The link works once: only one caller wins it, however many ask at the same time.
  const used = await consumeLink(token, "tiktok", { userId: w.userId, tenantId: w.link.tenantId });
  if (!used.ok) return { ok: false, error: "invalid", used: false };

  const r = await withActor(actor, () =>
    publishAction({
      caption,
      targets: ["TT"],
      ...(accountId ? { accounts: { TT: [accountId] } } : {}),
      media: { ...media, ...(durationSec ? { durationSec } : {}) },
      // Several photos: the list from the link row (never from the page), sent as one TikTok photo post.
      ...(prepared.mediaList ? { mediaList: prepared.mediaList } : {}),
      tiktok: {
        privacy: tt.privacy,
        allowComment: !!tt.allowComment,
        allowDuet: !!tt.allowDuet,
        allowStitch: !!tt.allowStitch,
        commercial: !!tt.commercial,
        yourBrand: !!tt.yourBrand,
        branded: !!tt.branded,
        // What the AI app set and the page showed (from the link row, never from the page): music for photos, the cover frame for a video.
        ...(prepared.autoAddMusic !== undefined ? { autoAddMusic: prepared.autoAddMusic } : {}),
        ...(prepared.coverMs !== undefined ? { coverMs: prepared.coverMs } : {}),
      },
    }),
  );
  if (!r.ok) return { ok: false, error: r.error, used: true };
  const out = r.results.find((x) => x.target === "TT");
  if (!out?.ok) return { ok: false, error: out?.error ?? "failed", used: true };
  return { ok: true, tenantId: w.link.tenantId, publishId: out.publishId, accountId: out.accountId };
}

/** The progress of a TikTok post made from the page (the link is used up by then, so this checks the person's own membership). */
export async function tiktokLinkStatusAction(tenantId: string, publishId: string, accountId?: string): Promise<{ ok: true; status: string; failReason?: string } | { ok: false; error: string }> {
  const userId = (await auth())?.user?.id;
  if (!userId || typeof tenantId !== "string" || typeof publishId !== "string") return { ok: false, error: "invalid" };
  const m = await db.membership.findFirst({ where: { userId, tenantId }, select: { role: true } });
  if (!m || !can(m.role, "publish")) return { ok: false, error: "invalid" };
  return withActor({ userId, tenantId }, () => tiktokStatusAction(publishId, accountId));
}
