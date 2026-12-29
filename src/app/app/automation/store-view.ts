import { cityFees, cityTimes } from "@/lib/shop/compose";
import type { loadShopState } from "@/lib/shop/state";
import { noticeRequired } from "@/lib/shop/ai-notice";
import { exponentOf, SHOP_CURRENCIES } from "@/lib/shop/money";
import { DEFAULT_ZONE, wallClock } from "@/lib/time-zone";
import type { StoreView } from "./shared";

type Store = NonNullable<Awaited<ReturnType<typeof loadShopState>>["store"]>;

/** A store's settings as the Auto replies and Auto posts screens edit them. */
export function storeView(store: Store, region?: string | null, zone: string = DEFAULT_ZONE, shopMoney: string = "USD"): StoreView {
  const outside = region === "outside";
  // A saved amount is shown in the currency it was saved in; with none saved, a shop outside Iraq starts on its own (shopCurrency).
  const saved = store.deliveryFeeMinor != null || Object.keys(cityFees(store)).length > 0;
  const currency = !outside ? "IQD" : !saved ? shopMoney : (SHOP_CURRENCIES as readonly string[]).includes(store.deliveryCurrency) ? store.deliveryCurrency : "IQD";
  const typed = (minor: number) => {
    const exp = exponentOf(currency);
    const value = minor / 10 ** exp;
    return Number.isInteger(value) ? String(value) : value.toFixed(exp);
  };
  return {
    id: store.id,
    automationEnabled: store.automationEnabled,
    commentRepliesOff: store.commentRepliesOff,
    ...(store.rulesOnly ? { rulesOnly: true } : {}),
    expiryDays: store.expiryDays,
    stopBefore: store.stopBefore ? wallClock(store.stopBefore.getTime(), zone).slice(0, 10) : "",
    likeComments: store.likeComments,
    autoHideSpam: store.autoHideSpam,
    deliveryFee: store.deliveryFeeMinor == null ? "" : typed(store.deliveryFeeMinor),
    deliveryCurrency: currency,
    chooseCurrency: outside,
    deliveryTime: store.deliveryTime ?? "",
    cityFees: Object.fromEntries(Object.entries(cityFees(store)).map(([k, v]) => [k, typed(v)])),
    cityTimes: cityTimes(store),
    autoMode: store.autoMode,
    autoPerDay: store.autoPerDay,
    aiReplies: store.aiReplies,
    aiBrief: store.aiBrief ?? "",
    aiNotice: noticeRequired(region) || store.aiNotice,
    aiNoticeLocked: noticeRequired(region),
    defaultDm: store.defaultDm ?? "",
    defaultTemplateId: store.defaultTemplateId,
    pausedReason: store.pausedReason,
    webhooksAt: store.webhooksAt ? store.webhooksAt.toISOString() : null,
  };
}
