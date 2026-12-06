// The section names as the person sees them in the app (the help tool returns them, so an answer can say where to tap).
import { adVideoEnabled } from "@/lib/advideo/enabled";
import { dict } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/lang";
import { profileEnabled } from "@/lib/shop/profile-shared";

export function uiNamesFor(lang: Lang): Record<string, string> {
  const t = dict(lang);
  return {
    today: t.nav.today,
    comments: t.nav.comments,
    messages: t.nav.messages,
    orders: t.nav.orders,
    whatsapp: t.wa.nav,
    publish: t.nav.publish,
    ...(adVideoEnabled() ? { ai_video: t.nav.video } : {}),
    auto_replies: t.nav.automation,
    auto_posts: t.nav.autopilot,
    boost: t.nav.boost,
    insights: t.nav.insights,
    settings: t.layout.settings,
    plan_and_billing: t.billing.title,
    ...(profileEnabled() ? { setup: t.setup.title } : {}),
  };
}
