// get_gituas_help: what Gituas knows about itself (what it does, where each thing is in the app, the plans and prices of this deployment, how to reach
// support). It used to be a 20 KB sheet at the top of every model call; now the model asks for it only when the person asks about Gituas itself.
// Read only, free, no customer text in it. The plans and prices are read from the same tables the product runs on, so the text cannot drift.

import { z } from "zod";
import type { Lang } from "@/lib/i18n/lang";
import { supportWhatsAppUrl } from "@/lib/support";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { uiNamesFor } from "../ui-names";
import { defineRead, type ReadResult, type ReadTool } from "../types";

const WORKING: Record<Lang, string> = { ckb: "زانیاری سەبارەت بە گیتواس دەخوێنمەوە…", ar: "أقرأ معلومات عن Gituas…", en: "Looking up how Gituas works…" };

const TOPICS = ["features", "plans", "screens", "support"] as const;

export const get_gituas_help: ReadTool = defineRead({
  name: "get_gituas_help",
  description:
    "What Gituas itself offers, from its own tables: topic features (what it does and how each part works), plans (every plan with its price, limits and what is included), screens (the names of the app's sections, as the person sees them, to say where to tap), support (the support WhatsApp number and link). " +
    "Leave topic out for all of them. Use it when the person asks how Gituas works, what a plan includes or costs, where something is in the app, or how to reach support; for THEIR plan and what is left of it use get_plan_usage. Free and never counted.",
  schema: z.object({ topic: z.enum(TOPICS).optional() }).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => WORKING[lang],
  async run(ctx, args): Promise<ReadResult> {
    const [{ aiPlanFacts, planFacts, product }, { opusAvailable }, { maxPlanOpen }, { adVideoEnabled }, { imageEnabled }, { workspacePlan }] = await Promise.all([
      import("@/lib/assistant/knowledge"),
      import("@/lib/ai/models"),
      import("@/lib/billing/prices"),
      import("@/lib/advideo/enabled"),
      import("@/lib/ai/image"),
      import("@/lib/shop/tenant-plans"),
    ]);
    // Max is described when it can be bought now, or when this workspace is on it already (the AI plan, or the older plan of a shop).
    const onMax = await workspacePlan(ctx.tenantId).then((p) => p.ai === "MAX" || p.shops.includes("MAX")).catch(() => false);
    const telegram = telegramEnabledFor(ctx.tenantId);
    const features = { max: opusAvailable() && (maxPlanOpen() || onMax), video: adVideoEnabled(), pictures: imageEnabled(), ...(telegram ? { telegram } : {}) };
    const want = (t: (typeof TOPICS)[number]) => !args.topic || args.topic === t;
    const data: Record<string, unknown> = {
      ...(want("features") ? { features: product(features) } : {}),
      ...(want("plans")
        ? {
            plans: aiPlanFacts(features),
            older_per_shop_plans: `Not sold to new accounts; only a workspace that already holds one renews it. ${planFacts(features)}`,
          }
        : {}),
      ...(want("screens") ? { screens: uiNamesFor(ctx.lang, { telegram }) } : {}),
      ...(want("support") ? { support_link: supportWhatsAppUrl() } : {}),
    };
    return { data, document: true };
  },
});

export const HELP_READ_TOOLS: ReadTool[] = [get_gituas_help];
