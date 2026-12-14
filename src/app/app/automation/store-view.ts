import { cityFees, cityTimes } from "@/lib/shop/compose";
import type { loadShopState } from "@/lib/shop/state";
import { noticeRequired } from "@/lib/shop/ai-notice";
import { DEFAULT_ZONE, wallClock } from "@/lib/time-zone";
import type { StoreView } from "./shared";

type Store = NonNullable<Awaited<ReturnType<typeof loadShopState>>["store"]>;

/** A store's settings as the Auto replies and Auto posts screens edit them. */
export function storeView(store: Store, region?: string | null, zone: string = DEFAULT_ZONE): StoreView {
  return {
    id: store.id,
    automationEnabled: store.automationEnabled,
    commentRepliesOff: store.commentRepliesOff,
    expiryDays: store.expiryDays,
    stopBefore: store.stopBefore ? wallClock(store.stopBefore.getTime(), zone).slice(0, 10) : "",
    likeComments: store.likeComments,
    autoHideSpam: store.autoHideSpam,
    deliveryFee: store.deliveryFeeMinor == null ? "" : String(store.deliveryFeeMinor),
    deliveryTime: store.deliveryTime ?? "",
    cityFees: Object.fromEntries(Object.entries(cityFees(store)).map(([k, v]) => [k, String(v)])),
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
