// A read with no account named, in a workspace that has several on one platform: every one of them is read, and each item says whose it is.
import { scopedAccount, withAccounts, type ScopedProvider } from "@/lib/oauth/account-scope";
import { withinDeadline, type Live } from "./reads-shared";

export interface Account {
  id: string;
  name: string;
}

/** Accounts read at the same time. */
const AT_ONCE = 3;

/** The accounts to go through: none when one was chosen or named, or fewer than two are connected (the read stays as it was). */
export async function severalAccounts(tenantId: string, provider: ScopedProvider): Promise<Account[] | null> {
  if (scopedAccount(provider)) return null;
  try {
    const { loadAccountLists } = await import("@/app/app/data");
    const list = (await loadAccountLists(tenantId))[provider];
    return list.length > 1 ? list.map((a) => ({ id: a.id, name: a.name })) : null;
  } catch {
    return null;
  }
}

/** `read` once per account, acting as it, each held to the deadline: one that fails or runs out of time costs only its own part. */
export async function eachAccount<T>(accounts: readonly Account[], provider: ScopedProvider, deadline: number, read: () => Promise<T>): Promise<{ account: Account; live: Live<T> }[]> {
  const out: { account: Account; live: Live<T> }[] = [];
  for (let i = 0; i < accounts.length; i += AT_ONCE) {
    out.push(...(await Promise.all(accounts.slice(i, i + AT_ONCE).map(async (account) => ({ account, live: await withinDeadline(deadline, () => withAccounts({ [provider]: account.id }, read)) })))));
  }
  return out;
}
