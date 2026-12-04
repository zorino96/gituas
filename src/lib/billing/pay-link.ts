// The direct payment link for MCP Unlimited, and the rule for which workspace a link may pay for. A Free workspace that has used its
// monthly MCP allowance gets this link in its AI app's chat; the link opens the ordinary confirm page (Wayl stays the only provider).
import { MCP_USD } from "@/lib/billing/prices";
import { SHOP_ORIGIN } from "@/lib/hosts";
import { can, type Role } from "@/lib/newsroom/roles";

/** The price the AI app tells the user, from the same table the invoice uses. */
export const MCP_PRICE_LABEL = `$${MCP_USD.UNLIMITED}/month`;

export const CONFIRM_PATH = "/app/billing/confirm";

/** The confirm page's path for MCP Unlimited, paying for one workspace (ws is only a request: the page checks it). */
export function mcpPayPath(tenantId: string): string {
  return `${CONFIRM_PATH}?product=MCP&plan=UNLIMITED&ws=${encodeURIComponent(tenantId)}`;
}

/** The link an AI app shows the user: https://gituas.com/app/billing/confirm?product=MCP&plan=UNLIMITED&ws=<workspace>. */
export function mcpPayLink(tenantId: string): string {
  return `${SHOP_ORIGIN}${mcpPayPath(tenantId)}`;
}

/** The confirm page's own address (path and query) rebuilt from its query keys, so a signed-out visitor returns to the same page after signing in. */
export function confirmNext(sp: { product?: unknown; plan?: unknown; store?: unknown; ws?: unknown }): string {
  const q = new URLSearchParams();
  for (const k of ["product", "plan", "store", "ws"] as const) {
    const v = sp[k];
    if (typeof v === "string" && v) q.set(k, v.slice(0, 80));
  }
  const s = q.toString();
  return s ? `${CONFIRM_PATH}?${s}` : CONFIRM_PATH;
}

/**
 * The workspace a payment is for. The `ws` request is honoured only when the signed-in person is a member of it, may pay there
 * (configure) and it is a Gituas shop workspace; in every other case it is ignored and the current workspace is used, with no error
 * that would tell a stranger whether a workspace id exists.
 */
export function pickPayWorkspace<W extends { id: string; kind: string; role: Role }>(members: readonly W[], current: W, wanted: unknown): W {
  if (typeof wanted !== "string" || !wanted || wanted === current.id) return current;
  const w = members.find((m) => m.id === wanted);
  return w && w.kind !== "NEWS" && can(w.role, "configure") ? w : current;
}
