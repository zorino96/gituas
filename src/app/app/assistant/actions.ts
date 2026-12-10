"use server";

import { adVideoEnabled } from "@/lib/advideo/enabled";
import { imageEnabled } from "@/lib/ai/image";
import { claimSlot, refundSlot, takeDaily } from "@/lib/ai/slots";
import { askAssistant, cleanTurns, plainName, type AttachmentInfo, type ChatTurn } from "@/lib/assistant/ask";
import { assistantCaps, ASSISTANT_SLOTS, NO_SHOP_CAPS, REFUNDS_PER_DAY } from "@/lib/assistant/caps";
import { loadAssistantState } from "@/lib/assistant/state";
import { loadNewsAssistantState } from "@/lib/assistant/state-news";
import { ACTIONS_PER_DAY, POSTS_PER_DAY } from "@/lib/chat/budget";
import { ASSISTANT_QUESTION_MICRO, bookNoShop, noShopRoom } from "@/lib/chat/no-shop-budget";
import { parseProposal, proposalLines, type ToolName } from "@/lib/assistant/tools";
import { runDeskTool } from "@/app/newsroom/run-desk-tool";
import { opusAvailable } from "@/lib/ai/models";
import { maxPlanOpen } from "@/lib/billing/prices";
import { dict, getLang } from "@/lib/i18n";
import { can } from "@/lib/newsroom/roles";
import type { ChatAttachment as SharedAttachment } from "@/lib/chat/types";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { randomUUID } from "node:crypto";
import { currentWorkspace, loadConnections } from "../data";
import { videoChoice } from "../video/choice";
import { cleanAttachments, resolveShop, runShopTool, type ToolResult as ShopToolResult } from "./run-shop-tool";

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

const baghdadNow = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 16).replace("T", " ");

/** A news desk asks about the same few things a day as a shop on a small plan. */
const NEWS_ASSISTANT_CAPS = { month: 120, day: 20 } as const;

/** The same, for a news desk: its own knowledge, its own state, its own tools. Nothing here reads a shop. */
async function askForDesk(ws: { id: string; name: string }, lang: Parameters<typeof dict>[0], turns: ChatTurn[], attachments: ChatAttachment[]): Promise<AssistantResult> {
  const t = dict(lang);
  const a = t.assistant;
  const slot = await claimSlot(ws.id, ASSISTANT_SLOTS, NEWS_ASSISTANT_CAPS);
  if (!slot.ok) return { ok: false, error: slot.error === "daily" ? a.limit : a.limitMonth, contact: true };
  try {
    const topics: Record<string, string> = t.nr.news.topics;
    const sections = { ...topics, breaking: a.news.fields.breaking };
    const state = await loadNewsAssistantState(ws.id, { desk: ws.name, sections });
    const answer = await askAssistant({
      tenantId: ws.id,
      lang,
      turns,
      uiNames: { ...t.nr.shell.nav.items },
      state,
      features: { max: false, video: false, pictures: imageEnabled() },
      attachments: attachments.map((x) => ({ id: x.id, kind: x.kind, name: x.name })),
      nowBaghdad: baghdadNow(),
      // Counted by the slots above; the desk's own AI budget is not spent on questions.
      uncounted: true,
      kind: "news",
    });
    const p = answer.action;
    let proposal: Extract<AssistantResult, { ok: true }>["proposal"] = null;
    if (p) {
      const files = Object.fromEntries(attachments.map((x) => [x.id, plainName(x.name) || x.kind]));
      const names = a.news.tools as Record<string, string>;
      proposal = {
        tool: p.tool,
        args: p.args,
        title: names[p.tool] ?? p.tool,
        lines: proposalLines(p, { ...a.fields, ...a.news.fields }, { files, sections }),
        nonce: randomUUID().replace(/-/g, "").slice(0, 16),
      };
    }
    return { ok: true, reply: answer.reply, followups: answer.followups, proposal };
  } catch {
    if ((await takeDaily(ws.id, "assistant_refund_day", 1, REFUNDS_PER_DAY).catch(() => 0)) > 0) {
      await refundSlot(ws.id, ASSISTANT_SLOTS, slot).catch(() => undefined);
    }
    return { ok: false, error: a.failed, contact: true };
  }
}

/** One question to the assistant. It explains, looks, and may propose one action; it changes nothing by itself. */
export async function askAssistantAction(input: { workspaceId: string; messages: ChatTurn[]; attachments?: ChatAttachment[] }): Promise<AssistantResult> {
  const lang = await getLang();
  const t = dict(lang);
  const a = t.assistant;
  const ws = await currentWorkspace();
  if (!ws) return { ok: false, error: a.signIn, contact: false };
  if (ws.kind !== "MERCHANT" && ws.kind !== "NEWS") return { ok: false, error: a.notShop, contact: true };
  // The answers look at billing and automation settings: only people who can open those may ask.
  if (!can(ws.role, "configure")) return { ok: false, error: t.nr.team.roles.notAllowed, contact: false };
  // The screen was opened for another workspace than the one the session is in now (a tab left behind).
  if (input?.workspaceId !== ws.id) return { ok: false, error: a.errors.otherWorkspace, contact: false };
  const turns = cleanTurns(input?.messages);
  if (!turns.length) return { ok: false, error: a.failed, contact: true };
  const attachments = cleanAttachments(input?.attachments, ws.id);
  if (ws.kind === "NEWS") return askForDesk(ws, lang, turns, attachments);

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
    const hasMax = state.shops.some((s) => s.plan === "MAX");
    const infos: AttachmentInfo[] = attachments.map((x) => ({ id: x.id, kind: x.kind, name: x.name }));
    const answer = await askAssistant({
      tenantId: ws.id,
      lang,
      turns,
      uiNames,
      state,
      features: { max: opusAvailable() && (maxPlanOpen() || hasMax), video, pictures: imageEnabled() },
      attachments: infos,
      nowBaghdad: baghdadNow(),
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
      proposal = {
        tool: p.tool,
        args: p.args,
        title: (a.tools as Record<string, string>)[p.tool] ?? p.tool,
        lines: proposalLines(p, a.fields, { files, shop: shop?.ok ? shop.shopName : undefined, ...(video ? { video } : {}) }),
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

/** Confirmations a desk may give in a day through the older assistant (a shop uses the chat's numbers in budget.ts). */
const DESK_ACTIONS_PER_DAY = 40;
const DESK_POSTS_PER_DAY = 15;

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
  if (ws.kind !== "MERCHANT" && ws.kind !== "NEWS") return { ok: false, error: a.notShop };
  if (!can(ws.role, "configure")) return { ok: false, error: t.nr.team.roles.notAllowed };

  if (input?.workspaceId !== ws.id) return { ok: false, error: a.errors.otherWorkspace };
  const atts = cleanAttachments(input?.attachments, ws.id);
  const proposal = parseProposal({ tool: input?.tool, args: input?.args }, new Set(atts.map((x) => x.id)), ws.kind === "NEWS" ? "news" : "shop");
  if (!proposal || typeof input?.nonce !== "string" || !/^[a-f0-9]{16}$/.test(input.nonce)) return { ok: false, error: a.errors.badAction };
  // One card runs once, whatever the screen does (a reload, a second tab, a double press that got through).
  if ((await takeDaily(ws.id, `chatrun_${input.nonce}`, 1, 1)) < 1) return { ok: false, error: a.errors.alreadyRun };
  if ((await takeDaily(ws.id, "chat_action_day", 1, ws.kind === "NEWS" ? DESK_ACTIONS_PER_DAY : ACTIONS_PER_DAY)) < 1) return { ok: false, error: a.errors.actionsLimit };
  // Publishing has its own, lower number.
  if ((proposal.tool === "post_now" || proposal.tool === "schedule_post") && (await takeDaily(ws.id, "chat_post_day", 1, ws.kind === "NEWS" ? DESK_POSTS_PER_DAY : POSTS_PER_DAY)) < 1) return { ok: false, error: a.errors.actionsLimit };

  if (ws.kind === "NEWS") return runDeskTool(ws.id, proposal.tool, proposal.args as Record<string, unknown>, atts, t);

  // The shop's tools live in run-shop-tool.ts (the chat's write tools run them too).
  return runShopTool({ tenantId: ws.id, t, tool: proposal.tool, args: proposal.args, attachments: atts, review: input.review !== false });
}
