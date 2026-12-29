import { scopedAccount } from "@/lib/oauth/account-scope";

import { ToolRefusal, type ToolCtx } from "@/lib/chat/types";

const NAMES = { META_FACEBOOK: ["Facebook Pages", "facebook_account"], META_INSTAGRAM: ["Instagram accounts", "instagram_account"] } as const;

/** With several accounts and none chosen a change would go to the newest one: refused, never guessed. */
export async function refuseSeveral(ctx: ToolCtx, provider: keyof typeof NAMES): Promise<void> {
  if (scopedAccount(provider)) return;
  const { loadAccountLists } = await import("@/app/app/data");
  const lists = await loadAccountLists(ctx.tenantId);
  if (lists[provider].length < 2) return;
  const [what, arg] = NAMES[provider];
  throw new ToolRefusal(`This workspace has several ${what} and none is chosen. Ask the person to choose one with show_accounts (or pass ${arg}, an id from list_accounts).`);
}
