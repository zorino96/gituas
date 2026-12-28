// Who asked the shop to stop writing, where the shop's region has to be looked up first. Pure word tests: webhook.ts (isStopWord).

import { isOutsideShop } from "@/lib/workspace/outside";
import { isStopWord } from "./webhook";

/** The region is read only for words that count outside Iraq alone, so a shop in Iraq costs no query and hears what it heard before. */
export async function askedToStopShop(tenantId: string, text: string): Promise<boolean> {
  return isStopWord(text) || (isStopWord(text, true) && (await isOutsideShop(tenantId)));
}
