"use server";

import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { isAppOrigin } from "@/lib/hosts";
import { isOwnReturnPath } from "@/lib/oauth/return-to";
import { cancelFacebookPageChoice, completeFacebookPageChoice } from "@/lib/oauth/flow";

/** Back to where the connect started — only ever one of our own surfaces, on one of our own domains. */
function withParam(path: string, key: string, value: string): string {
  const url = new URL(path, "https://x");
  const ownOrigin = url.origin === "https://x" || isAppOrigin(url.origin);
  if (!ownOrigin || !isOwnReturnPath(url.pathname)) {
    return `/app/settings?${key}=${encodeURIComponent(value)}`;
  }
  url.searchParams.set(key, value);
  return url.origin === "https://x" ? url.pathname + url.search : url.toString();
}

/** Connect the Page the person picked, then return them where the connect started. */
export async function choosePageAction(formData: FormData): Promise<void> {
  const session = await auth();
  const userId = session?.user?.id;
  const choiceId = String(formData.get("c") ?? "");
  if (!userId) redirect("/login");
  let done: { redirectTo: string; limit?: number } | null = null;
  try {
    const pageIds = formData.getAll("page").map(String).filter(Boolean).slice(0, 100);
    done = await completeFacebookPageChoice(choiceId, pageIds, userId);
  } catch (err) {
    console.error("[oauth:facebook] page choice failed:", err instanceof Error ? err.message : "unknown error");
  }
  if (!done) redirect(`/connect/facebook?c=${encodeURIComponent(choiceId)}&error=1`);
  // Over the plan's limit of accounts: back to where the connect started, with the reason.
  if (done.limit) redirect(withParam(done.redirectTo, "error", "account_limit"));
  redirect(withParam(done.redirectTo, "connected", "meta_facebook"));
}

export async function cancelPageChoiceAction(formData: FormData): Promise<void> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) redirect("/login");
  const done = await cancelFacebookPageChoice(String(formData.get("c") ?? ""), userId);
  redirect(done ? withParam(done.redirectTo, "error", "access_denied") : "/");
}
