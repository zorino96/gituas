// The accounts a tool call may name (facebook_account / instagram_account / youtube_account), each checked against the workspace's own
// connected ones. Used by the MCP tools and by the chat tools that take the same arguments, so both front doors answer alike.
import { loadAccountLists } from "@/app/app/data";
import type { AccountChoice } from "@/lib/oauth/account-scope";

export const ACCOUNT_ARGS = [
  ["facebook_account", "META_FACEBOOK", "Facebook Page"],
  ["instagram_account", "META_INSTAGRAM", "Instagram account"],
  ["youtube_account", "YOUTUBE", "YouTube channel"],
] as const;

/** The accounts the caller named, each checked against this workspace's connected ones. */
export async function chosenAccounts(args: Record<string, unknown>, tenantId: string): Promise<{ ok: true; choice: AccountChoice } | { ok: false; sentence: string }> {
  const asked = ACCOUNT_ARGS.filter(([arg]) => typeof args[arg] === "string" && (args[arg] as string).trim());
  if (!asked.length) return { ok: true, choice: {} };
  const lists = await loadAccountLists(tenantId);
  const choice: AccountChoice = {};
  for (const [arg, provider, what] of asked) {
    const id = (args[arg] as string).trim();
    const have = lists[provider];
    if (!have.some((a) => a.id === id)) {
      const valid = have.slice(0, 25).map((a) => `${a.id} (${a.name})`).join(", ");
      return { ok: false, sentence: `${arg} "${id.slice(0, 120)}" is not ${provider === "META_INSTAGRAM" ? "an" : "a"} ${what} connected to this workspace. ${valid ? `Use one of these ids from list_accounts: ${valid}.` : `No ${what} is connected.`}` };
    }
    choice[provider] = id;
  }
  return { ok: true, choice };
}
