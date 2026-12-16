// The direct payment link for MCP Unlimited, and the rule for which workspace a link may pay for. A Free workspace that has used its
// monthly MCP allowance gets this link in its AI app's chat; the link opens the ordinary confirm page (Wayl stays the only provider).
import { MCP_LATER_USD, MCP_USD, MCP_YEAR_PLAN } from "@/lib/billing/prices";
import { SHOP_ORIGIN } from "@/lib/hosts";
import { can, type Role } from "@/lib/workspace/roles";

/** The prices the AI app tells the user, from the same table the invoice uses: US dollars only. The monthly one is this workspace's (mcpUsdFor). */
export const mcpPriceLabel = (monthUsd: number): string => (monthUsd === MCP_LATER_USD ? `$${monthUsd}/month` : `$${monthUsd} for the first month, then $${MCP_LATER_USD}/month`);
export const MCP_YEAR_PRICE_LABEL = `$${MCP_USD[MCP_YEAR_PLAN]}/year (one month free)`;

export const CONFIRM_PATH = "/app/billing/confirm";

/** The confirm page's path for MCP Unlimited, paying for one workspace (ws is only a request: the page checks it). */
export function mcpPayPath(tenantId: string, plan = "UNLIMITED"): string {
  return `${CONFIRM_PATH}?product=MCP&plan=${plan}&ws=${encodeURIComponent(tenantId)}`;
}

/** The link an AI app shows the user: https://gituas.com/app/billing/confirm?product=MCP&plan=UNLIMITED&ws=<workspace>. */
export function mcpPayLink(tenantId: string): string {
  return `${SHOP_ORIGIN}${mcpPayPath(tenantId)}`;
}

/** The same for a year of MCP Unlimited. */
export function mcpYearPayLink(tenantId: string): string {
  return `${SHOP_ORIGIN}${mcpPayPath(tenantId, MCP_YEAR_PLAN)}`;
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
 * (billing: the owner); in every other case it is ignored and the current workspace is used, with no error
 * that would tell a stranger whether a workspace id exists.
 */
export function pickPayWorkspace<W extends { id: string; kind: string; role: Role }>(members: readonly W[], current: W, wanted: unknown): W {
  if (typeof wanted !== "string" || !wanted || wanted === current.id) return current;
  const w = members.find((m) => m.id === wanted);
  return w && can(w.role, "billing") ? w : current;
}

/**
 * Same rule, for a request that NAMED a workspace: the named workspace, or null when it cannot be honoured (not a member, may not pay
 * there, junk, or the key given twice). A named workspace is never swapped for the current one: a person who opens a link for
 * workspace A with workspace B signed in would otherwise pay for B. The caller shows the same plain "invalid" for every null, so it
 * does not tell a stranger whether the id exists. Nothing named (undefined or empty) means the current workspace.
 */
export function resolvePayWorkspace<W extends { id: string; kind: string; role: Role }>(members: readonly W[], current: W, wanted: unknown): W | null {
  if (wanted === undefined || wanted === "") return current;
  if (typeof wanted !== "string") return null;
  if (wanted === current.id) return current;
  const w = pickPayWorkspace(members, current, wanted);
  return w.id === wanted ? w : null;
}
