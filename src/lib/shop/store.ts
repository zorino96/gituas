import { db } from "@/lib/db";
import { claimLaunchPromo } from "@/lib/billing/promo";
import { claimTrial, type TrialClaimant } from "@/lib/billing/free-trial";
import { noteAccountMoved, noteNotSubscribed } from "@/lib/oauth/gaps";
import { afterReconnect } from "./broken";
import { accountFor, subscribeWebhooks, type MetaPlatform } from "./meta-client";

type StoreSlots = { id: string; fbPageId: string | null; igUserId: string | null };

/**
 * Which existing store a newly connected account joins. Only a tenant with
 * exactly one store, whose slot for this platform is empty, is unambiguous;
 * anything else gets a new store (the operator can merge later).
 */
export function pickStoreForAccount(stores: StoreSlots[], platform: MetaPlatform): string | null {
  if (stores.length !== 1) return null;
  const only = stores[0];
  const free = platform === "META_FACEBOOK" ? !only.fbPageId : !only.igUserId;
  return free ? only.id : null;
}

/** When an account moves to another workspace's store, which slot of the old store to clear. */
export function slotToClear(platform: MetaPlatform): { fbPageId: null } | { igUserId: null } {
  return platform === "META_FACEBOOK" ? { fbPageId: null } : { igUserId: null };
}

/**
 * Called after a Page or Instagram credential is saved. It creates or links the
 * merchant's store, clears the token pause of this side only, and subscribes the account to
 * webhooks. It never throws into the connect
 * flow; the caller catches.
 */
export async function connectStore(
  tenantId: string,
  platform: MetaPlatform,
  accountId: string,
  accountName: string,
  who: TrialClaimant = {},
): Promise<string | null> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { kind: true, unlimited: true } });
  if (tenant?.kind !== "MERCHANT") return null;

  // ML-4: the account goes into the ledger for good, and a new workspace whose accounts nobody claimed before starts its Free trial.
  // `who` is the person connecting: the same person gets one trial across workspaces.
  await claimTrial(tenantId, [{ platform: platform === "META_FACEBOOK" ? "FB_PAGE" : "IG_USER", externalId: accountId }], who);

  const slot = platform === "META_FACEBOOK" ? { fbPageId: accountId } : { igUserId: accountId };
  const extra = platform === "META_INSTAGRAM" ? { igUsername: accountName.replace(/^@/, "") } : {};

  const SELECT = { id: true, tenantId: true, fbPageId: true, igUserId: true, pausedReason: true } as const;
  let store = await db.store.findFirst({ where: slot, select: SELECT });
  if (store && store.tenantId !== tenantId) {
    // the newest connection wins: whoever connected this account last (they can log into it) now owns it for automation
    await db.store.update({ where: { id: store.id }, data: slotToClear(platform) });
    await noteAccountMoved(store.tenantId, tenantId, platform, accountId, accountName);
    store = null;
  }
  if (!store) {
    const stores = await db.store.findMany({ where: { tenantId }, select: { id: true, fbPageId: true, igUserId: true } });
    const target = pickStoreForAccount(stores, platform);
    store = target
      ? await db.store.update({ where: { id: target }, data: { ...slot, ...extra }, select: SELECT })
      : await db.store.create({
          // A workspace that redeemed a test code keeps having no limits: its new shops are born UNLIMITED.
          data: { tenantId, name: accountName, ...slot, ...extra, ...(tenant.unlimited ? { plan: "UNLIMITED" as const } : {}) },
          select: SELECT,
        });
    // A brand-new shop may get the launch offer (the first three new shops: Pro free for a week).
    if (!target && !tenant.unlimited) await claimLaunchPromo(tenantId, store.id);
  }
  await db.store.update({ where: { id: store.id }, data: { pausedReason: afterReconnect(store.pausedReason, platform), ...extra } });

  const acc = await accountFor(store, platform);
  if (acc) {
    let subscribed = (await subscribeWebhooks(acc)).ok;
    // A timeout or a passing refusal: once more, and then the person is told (without this nothing ever arrives).
    if (!subscribed) subscribed = (await subscribeWebhooks(acc)).ok;
    if (subscribed) await db.store.update({ where: { id: store.id }, data: { webhooksAt: new Date() } });
    else await noteNotSubscribed(tenantId, platform, accountId, accountName);
  }
  return store.id;
}
