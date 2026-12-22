// get_shop_playbook: what was learned from the shop's past buyer chats, worded for the owner. Not untrusted: the playbook is made of fixed
// codes only (src/lib/shop/playbook/codes.ts), never of a buyer's text. Offered only while PLAYBOOK_ENABLED=1 (chat/registry.ts).

import { z } from "zod";

import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n/lang";
import { playbookEnabled } from "@/lib/shop/playbook/flag";
import { loadPlaybook } from "@/lib/shop/playbook/store";
import { PLAYBOOK_WORDS } from "@/lib/shop/playbook/text";
import { defineRead, type ReadResult, type ReadTool, type ViewBlock } from "../types";
import { isolateLtr, localIso } from "./reads-shared";
import { shopFor } from "./writes-common";

const WORKING: Record<Lang, string> = { ckb: "ئەوەی لە کڕیارەکان فێربووین دەخوێنمەوە…", ar: "أقرأ ما تعلمناه من الزبائن…", en: "Reading what was learned from your buyers…" };

const get_shop_playbook = defineRead({
  name: "get_shop_playbook",
  description:
    "What Gituas learned from the shop's past buyer chats: what buyers ask most, reply habits that work, the busiest hours and up to three tips. Use it when the owner asks what was learned from their buyers or messages, or for the shop playbook. It takes no arguments and changes nothing.",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "configure",
  risk: "read",
  label: (lang) => WORKING[lang],
  async run(ctx): Promise<ReadResult> {
    if (!playbookEnabled()) return { data: { available: false, note: "The shop playbook is not switched on for this account." } };
    const w = PLAYBOOK_WORDS[ctx.lang];
    const shop = await shopFor(ctx);
    const [playbook, row] = await Promise.all([
      loadPlaybook(ctx.tenantId, shop.store.id),
      db.store.findFirst({ where: { id: shop.store.id, tenantId: ctx.tenantId }, select: { aiReplies: true } }),
    ]);
    const smartReplies = !!row?.aiReplies;
    const shopName = shop.shopCount > 1 ? shop.shopName : undefined;
    const data = playbook?.data;
    if (!data) {
      const text = smartReplies ? w.notEnough : w.smartOff;
      return { data: { available: false, shop: shopName, smartReplies, note: text }, view: [{ kind: "note", text }] };
    }

    const questions = data.questions.map((c) => w.questions[c]);
    const styles = data.styles.map((c) => w.styles[c]);
    const hours = data.peakHours.map((h) => `${String(h).padStart(2, "0")}:00`);
    const tips = data.tips.map((c) => w.tips[c]);
    const updated = localIso(playbook.generatedAt)?.slice(0, 10) ?? null;

    const view: ViewBlock[] = [];
    const list = (title: string, items: string[]) => {
      if (items.length) view.push({ kind: "list", title, items: items.map((x) => ({ title: x })) });
    };
    list(w.questionsTitle, questions);
    list(w.stylesTitle, styles);
    list(w.peakHoursTitle, hours.map(isolateLtr));
    list(w.tipsTitle, tips);
    if (!smartReplies) view.push({ kind: "note", text: w.smartOff });
    if (updated) view.push({ kind: "note", text: `${w.updated}: ${isolateLtr(updated)}` });

    return {
      data: {
        available: true,
        shop: shopName,
        smartReplies,
        updated,
        basedOnMessages: playbook.basedOn,
        buyersAskMost: questions,
        replyHabits: styles,
        busiestHours: hours,
        tips,
      },
      view,
    };
  },
});

export const PLAYBOOK_READ_TOOLS: ReadTool[] = [get_shop_playbook];
