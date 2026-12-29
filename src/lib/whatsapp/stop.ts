// Who asked the shop to stop writing, where the shop's region has to be looked up first. Pure word tests: webhook.ts (isStopWord).

import { STOP_MARK } from "@/lib/shop/rules/optout";
import { isOutsideShop } from "@/lib/workspace/outside";
import { isStopWord } from "./webhook";

/**
 * The region is read only for words that count outside Iraq alone, so a shop in Iraq costs no query and hears what it heard before.
 * `intent` is the stored one of that message: STOP_MARK when its label heard a stop request (only ever written outside Iraq).
 */
export async function askedToStopShop(tenantId: string, text: string, intent?: string | null): Promise<boolean> {
  return intent === STOP_MARK || isStopWord(text) || (isStopWord(text, true) && (await isOutsideShop(tenantId)));
}
