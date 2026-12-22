// reset_shop_playbook: forgets what was learned from the shop's buyer chats. Offered only while PLAYBOOK_ENABLED=1 (chat/registry.ts).

import { z } from "zod";

import { dict } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/lang";
import { playbookEnabled } from "@/lib/shop/playbook/flag";
import { resetPlaybook } from "@/lib/shop/playbook/store";
import { PLAYBOOK_WORDS } from "@/lib/shop/playbook/text";
import { defineWrite, type Card, type WriteResult, type WriteTool } from "../types";
import { inShop, refuse, shopFor, words } from "./writes-common";

const WORKING = words("ئەوەی فێربووین دەسڕمەوە…", "أمسح ما تعلمناه…", "Erasing what was learned…");
const EFFECT = words(
  "هەموو ئەوەی لە چاتی کڕیارەکان فێربووین دەسڕێتەوە. فێربوون لە نامە نوێیەکانەوە دەست پێ دەکاتەوە.",
  "يُمسح كل ما تعلمناه من محادثات الزبائن، ويبدأ التعلم من جديد من الرسائل القادمة.",
  "Everything learned from buyer chats is erased. Learning starts again from new messages.",
);
const FAILED = words("نەتوانرا بسڕدرێتەوە. دووبارە هەوڵبدەرەوە.", "تعذّر المسح. حاول مرة أخرى.", "It could not be reset. Try again.");
const OFF = "The shop playbook is not switched on for this account.";

const reset_shop_playbook = defineWrite({
  name: "reset_shop_playbook",
  description:
    "Erase what Gituas learned from the shop's past buyer chats (the shop playbook); learning starts again from new messages only. Use it only when the owner asks to reset, erase or forget it, never to read it. It takes no arguments.",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "configure",
  risk: "low",
  label: (lang: Lang) => WORKING[lang],
  async card(ctx): Promise<Card> {
    if (!playbookEnabled()) return refuse(OFF);
    const shop = await shopFor(ctx);
    const w = PLAYBOOK_WORDS[ctx.lang];
    return {
      title: w.title,
      lines: [
        { label: w.reset, value: EFFECT[ctx.lang] },
        ...(shop.shopCount > 1 && shop.shopName ? [{ label: dict(ctx.lang).assistant.fields.shop, value: shop.shopName }] : []),
      ],
    };
  },
  async execute(ctx): Promise<WriteResult> {
    if (!playbookEnabled()) return refuse(OFF);
    const shop = await shopFor(ctx);
    if (!(await resetPlaybook(ctx.tenantId, shop.store.id))) return { ok: false, text: FAILED[ctx.lang] };
    return { ok: true, text: inShop(ctx.lang, PLAYBOOK_WORDS[ctx.lang].resetDone, shop) };
  },
});

export const PLAYBOOK_WRITE_TOOLS: WriteTool[] = [reset_shop_playbook];
