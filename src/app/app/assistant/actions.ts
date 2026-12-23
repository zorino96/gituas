"use server";

import { adVideoEnabled } from "@/lib/advideo/enabled";
import { imageEnabled } from "@/lib/ai/image";
import { claimSlot, refundSlot, takeDaily } from "@/lib/ai/slots";
import { askAssistant, cleanTurns, plainName, type AttachmentInfo, type ChatTurn } from "@/lib/assistant/ask";
import { assistantCaps, ASSISTANT_SLOTS, NO_SHOP_CAPS, REFUNDS_PER_DAY } from "@/lib/assistant/caps";
import { loadAssistantState } from "@/lib/assistant/state";
import { ACTIONS_PER_DAY, POSTS_PER_DAY } from "@/lib/chat/budget";
import { ASSISTANT_QUESTION_MICRO, bookNoShop, noShopRoom } from "@/lib/chat/no-shop-budget";
import { parseProposal, proposalLines, type ToolName } from "@/lib/assistant/tools";
import { opusAvailable } from "@/lib/ai/models";
import { maxPlanOpen } from "@/lib/billing/prices";
import { dict, getLang } from "@/lib/i18n";
import { can } from "@/lib/workspace/roles";
import { db } from "@/lib/db";
import { feeCurrency, isOutsideShop } from "@/lib/workspace/outside";
import type { ChatAttachment as SharedAttachment } from "@/lib/chat/types";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { randomUUID } from "node:crypto";
import { currentWorkspace, loadConnections } from "../data";
import { videoChoice } from "../video/choice";
import { cleanAttachments, resolveShop, runShopTool, type ToolResult as ShopToolResult } from "./run-shop-tool";
import { inZone, wallClock, zoneOf } from "@/lib/time-zone";
import { withZone } from "@/lib/zone-scope";

/** A file the owner attached in the chat, as the screen keeps it. The address is checked in run-shop-tool.ts, never trusted. */
export type ChatAttachment = SharedAttachment;

export type AssistantResult =
  | {
      ok: true;
      reply: string;
      followups: string[];
      /** An action the owner may confirm: the values as the card shows them. */
      proposal: { tool: ToolName; args: Record<string, unknown>; title: string; lines: { label: string; value: string }[]; nonce: string } | null;
    }
  /** `contact`: the person is offered the support number with the message. */
  | { ok: false; error: string; contact: boolean };

export type ToolResult = ShopToolResult;

/** One question to the assistant. It explains, looks, and may propose one action; it changes nothing by itself. */
export async function askAssistantAction(input: { workspaceId: string; messages: ChatTurn[]; attachments?: ChatAttachment[] }): Promise<AssistantResult> {
  const lang = await getLang();
  const t = dict(lang);
  const a = t.assistant;
  const ws = await currentWorkspace();
  if (!ws) return { ok: false, error: a.signIn, contact: false };
  if (ws.kind !== "MERCHANT") return { ok: false, error: a.notShop, contact: true };
  // The answers look at billing and automation settings: only people who can open those may ask.
  if (!can(ws.role, "configure")) return { ok: false, error: t.common.notAllowed, contact: false };
  // The screen was opened for another workspace than the one the session is in now (a tab left behind).
  if (input?.workspaceId !== ws.id) return { ok: false, error: a.errors.otherWorkspace, contact: false };
  const zone = zoneOf(ws);
  const turns = cleanTurns(input?.messages);
  if (!turns.length) return { ok: false, error: a.failed, contact: true };
  const attachments = cleanAttachments(input?.attachments, ws.id);

  const limits = await limitsOf(ws.id);
  const noShop = limits.aiUsd <= 0;
  // A workspace with no shop has no allowance: its questions are booked against a small fixed monthly budget (no-shop-budget.ts).
  if (noShop && !(await noShopRoom(ws.id))) return { ok: false, error: a.limitMonth, contact: true };
  const slot = await claimSlot(ws.id, ASSISTANT_SLOTS, noShop ? NO_SHOP_CAPS : assistantCaps(limits.aiUsd));
  if (!slot.ok) return { ok: false, error: slot.error === "daily" ? a.limit : a.limitMonth, contact: true };

  // The question's model call is booked whether it answered or not (a failure may have been paid for).
  let booked = false;
  const bookQuestion = async () => {
    if (!noShop || booked) return;
    booked = true;
    await bookNoShop(ws.id, ASSISTANT_QUESTION_MICRO);
  };
  try {
    const conns = await loadConnections(ws.id);
    const state = await loadAssistantState(ws.id, {
      facebook: { connected: !!conns.META_FACEBOOK.connected, name: conns.META_FACEBOOK.name },
      instagram: { connected: !!conns.META_INSTAGRAM.connected, name: conns.META_INSTAGRAM.name },
      tiktok: { connected: !!conns.TIKTOK.connected },
      youtube: { connected: !!conns.YOUTUBE.connected },
    });
    const video = adVideoEnabled();
    const uiNames: Record<string, string> = {
      today: t.nav.today,
      comments: t.nav.comments,
      messages: t.nav.messages,
      orders: t.nav.orders,
      whatsapp: t.wa.nav,
      publish: t.nav.publish,
      ...(video ? { ai_video: t.nav.video } : {}),
      auto_replies: t.nav.automation,
      auto_posts: t.nav.autopilot,
      boost: t.nav.boost,
      insights: t.nav.insights,
      settings: t.layout.settings,
      plan_and_billing: t.billing.title,
    };
    const hasMax = state.activePlan === "MAX";
    const infos: AttachmentInfo[] = attachments.map((x) => ({ id: x.id, kind: x.kind, name: x.name }));
    const answer = await askAssistant({
      tenantId: ws.id,
      lang,
      turns,
      uiNames,
      state,
      features: { max: opusAvailable() && (maxPlanOpen() || hasMax), video, pictures: imageEnabled() },
      attachments: infos,
      nowBaghdad: wallClock(Date.now(), zone).slice(0, 16).replace("T", " "),
      zone,
      uncounted: noShop,
    }).finally(bookQuestion);
    const p = answer.action;
    let proposal: Extract<AssistantResult, { ok: true }>["proposal"] = null;
    if (p) {
      const connectedIds = [conns.META_FACEBOOK.accountId, conns.META_INSTAGRAM.accountId].filter((id): id is string => !!id);
      const shop = await resolveShop(ws.id, connectedIds, (p.args as { product?: unknown }).product).catch(() => null);
      const files = Object.fromEntries(attachments.map((x) => [x.id, plainName(x.name) || x.kind]));
      // A video's card names the language and the kind it will really be made in (the store's own default when the model named none).
      const video =
        p.tool === "make_video" && shop?.ok
          ? await videoChoice(shop.store.id, shop.store.videoLang, { lang: (p.args as { language?: unknown }).language, kind: (p.args as { kind?: unknown }).kind, hasProduct: !!shop.productId }).catch(() => null)
          : null;
      // Outside Iraq a new product's price is saved in dollars, and so is a delivery fee unless the store's fees are already in dinar:
      // the card's labels say which.
      let fields = a.fields;
      const fee = p.tool === "set_shop_options" && typeof (p.args as { deliveryFee?: unknown }).deliveryFee === "string";
      if ((p.tool === "add_product" || fee) && (await isOutsideShop(ws.id))) {
        if (!fee) fields = { ...fields, price: fields.priceUsd };
        else if (shop?.ok) {
          const stored = await db.store.findUnique({ where: { id: shop.store.id }, select: { deliveryFeeMinor: true, deliveryCurrency: true, deliveryCityFees: true } });
          if (feeCurrency(true, stored ?? {}, { fee: true }) === "USD") fields = { ...fields, opts: { ...fields.opts, deliveryFee: fields.opts.deliveryFeeUsd } };
        }
      }
      proposal = {
        tool: p.tool,
        args: p.args,
        title: (a.tools as Record<string, string>)[p.tool] ?? p.tool,
        lines: proposalLines(p, { ...fields, when: inZone(a.fields.when, zone, t) }, { files, shop: shop?.ok ? shop.shopName : undefined, ...(video ? { video } : {}) }),
        nonce: randomUUID().replace(/-/g, "").slice(0, 16),
      };
    }
    return { ok: true, reply: answer.reply, followups: answer.followups, proposal };
  } catch {
    // No answer was made: the place goes back. A shop with an allowance has no count to guard (its calls are metered); the other
    // workspaces get it back a few times a day only (a failure after a paid call must not loop for free).
    if (!noShop || (await takeDaily(ws.id, "assistant_refund_day", 1, REFUNDS_PER_DAY).catch(() => 0)) > 0) {
      await refundSlot(ws.id, ASSISTANT_SLOTS, slot).catch(() => undefined);
    }
    return { ok: false, error: a.failed, contact: true };
  }
}

/**
 * Runs a proposal the owner confirmed. Everything is checked again here (the screen is not trusted): the tool must
 * be on the list, the arguments must fit, every file must be the workspace's own upload, and each tool goes through
 * the same server action the app's own screens use, with that action's own checks and limits.
 */
export async function runToolAction(input: {
  workspaceId: string;
  nonce: string;
  tool: string;
  args: unknown;
  attachments?: ChatAttachment[];
  /** "Let Gituas review my idea first" (default yes): the same switch as in Publish and in the Video section. */
  review?: boolean;
}): Promise<ToolResult> {
  const lang = await getLang();
  const t = dict(lang);
  const a = t.assistant;
  const ws = await currentWorkspace();
  if (!ws) return { ok: false, error: a.signIn };
  if (ws.kind !== "MERCHANT") return { ok: false, error: a.notShop };
  if (!can(ws.role, "configure")) return { ok: false, error: t.common.notAllowed };

  if (input?.workspaceId !== ws.id) return { ok: false, error: a.errors.otherWorkspace };
  const atts = cleanAttachments(input?.attachments, ws.id);
  const proposal = parseProposal({ tool: input?.tool, args: input?.args }, new Set(atts.map((x) => x.id)));
  if (!proposal || typeof input?.nonce !== "string" || !/^[a-f0-9]{16}$/.test(input.nonce)) return { ok: false, error: a.errors.badAction };
  // One card runs once, whatever the screen does (a reload, a second tab, a double press that got through).
  if ((await takeDaily(ws.id, `chatrun_${input.nonce}`, 1, 1)) < 1) return { ok: false, error: a.errors.alreadyRun };
  if ((await takeDaily(ws.id, "chat_action_day", 1, ACTIONS_PER_DAY)) < 1) return { ok: false, error: a.errors.actionsLimit };
  // Publishing has its own, lower number.
  if ((proposal.tool === "post_now" || proposal.tool === "schedule_post") && (await takeDaily(ws.id, "chat_post_day", 1, POSTS_PER_DAY)) < 1) return { ok: false, error: a.errors.actionsLimit };

  // The shop's tools live in run-shop-tool.ts (the chat's write tools run them too).
  return withZone(zoneOf(ws), () => runShopTool({ tenantId: ws.id, t, tool: proposal.tool, args: proposal.args, attachments: atts, review: input.review !== false }));
}
