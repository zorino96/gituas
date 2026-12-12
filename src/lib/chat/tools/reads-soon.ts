// get_coming_soon: what the person may ask for that Gituas can get from a platform but has no permission for yet (Facebook Page
// statistics, TikTok ad campaigns, Facebook and Instagram paid ads, TikTok scheduling, new TikTok connections).
// Read only and free: it looks at the environment and the workspace's own connected Pages, never at a platform. The list lives in
// src/lib/platform/coming-soon.ts, so an entry leaves it by itself when its permission is approved. MCP exposes the same tool.

import { z } from "zod";

import type { Lang } from "@/lib/i18n/lang";
import { soonEntry } from "@/lib/platform/coming-soon";
import { soonFor } from "@/lib/platform/coming-soon-facts";
import { defineRead, type ReadResult, type ReadTool, type ViewBlock } from "../types";

const W: Record<"working" | "title" | "none", Record<Lang, string>> = {
  working: { ckb: "ئەوەی بەم زووانە بەردەست دەبێت دەپشکنم…", ar: "أتحقق مما سيتوفر قريباً…", en: "Checking what is coming soon…" },
  title: { ckb: "بەم زووانە بەردەست دەبێت", ar: "سيتوفر قريباً", en: "Coming soon" },
  none: { ckb: "ئێستا هیچ شتێک چاوەڕێی مۆڵەتی پلاتفۆرم نییە.", ar: "لا شيء ينتظر إذن منصة الآن.", en: "Nothing is waiting for a platform permission right now." },
};

export const get_coming_soon = defineRead({
  name: "get_coming_soon",
  description:
    "Lists what Gituas can get from a platform but has no permission for yet and will offer soon, each with what works today instead. " +
    "Call it when the person asks for something that is not available yet (Facebook Page statistics, creating TikTok ads, Facebook or Instagram paid ads, scheduling a TikTok post), then say only what this tool returned is coming soon and offer what works now. " +
    "Connecting a Facebook, Instagram, TikTok, YouTube or WhatsApp account works now unless this tool's answer names it: call show_accounts for that. " +
    "Free and never counted. It takes no arguments.",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => W.working[lang],
  async run(ctx): Promise<ReadResult> {
    const ids = await soonFor(ctx.tenantId);
    const items = ids.map((id) => soonEntry(id, ctx.lang));
    const view: ViewBlock[] = items.length
      ? [{ kind: "list", title: W.title[ctx.lang], items: items.map((e) => ({ title: e.name, sub: `${e.message} ${e.works_now}`})) }]
      : [{ kind: "note", text: W.none[ctx.lang], tone: "info" }];
    return {
      data: {
        count: items.length,
        coming_soon: items,
        note: items.length
          ? "Tell the person, in their language, that the thing they asked for is coming soon and offer what works now. Never say it is not supported."
          : "Nothing is waiting for a platform permission: whatever the person asked for is not a permission matter.",
      },
      view,
    };
  },
});

export const SOON_READ_TOOLS: ReadTool[] = [get_coming_soon];
