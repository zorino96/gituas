"use server";

import { headers } from "next/headers";

import { currentWorkspace, listWorkspaces } from "@/app/app/data";
import { resolvePayWorkspace } from "@/lib/billing/pay-link";
import { startCheckout, type CheckoutResult } from "@/lib/billing/invoices";
import { isAppOrigin, NEWSROOM_ORIGIN, SHOP_ORIGIN } from "@/lib/hosts";
import { dict, getLang } from "@/lib/i18n";
import { can } from "@/lib/newsroom/roles";

/** Return the buyer to the domain they are on, when it is one of ours. */
async function origin(fallback: string): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const o = host ? `${h.get("x-forwarded-proto") ?? "https"}://${host}` : fallback;
  return isAppOrigin(o) ? o : fallback;
}

export async function startShopCheckoutAction(storeId: string, plan: string): Promise<CheckoutResult> {
  const lang = await getLang();
  const [ws, t] = await Promise.all([currentWorkspace(), dict(lang)]);
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (!can(ws.role, "configure")) return { ok: false, error: t.nr.team.roles.notAllowed };
  return startCheckout({ tenantId: ws.id, product: "SHOP", plan, storeId, origin: await origin(SHOP_ORIGIN), returnPath: "/app/billing", lang });
}

export async function startNewsCheckoutAction(plan: string): Promise<CheckoutResult> {
  const [ws, t] = await Promise.all([currentWorkspace(), getLang().then(dict)]);
  if (!ws) return { ok: false, error: t.actions.common.signIn };
  if (ws.kind !== "NEWS" || !can(ws.role, "configure")) return { ok: false, error: t.nr.team.roles.notAllowed };
  return startCheckout({ tenantId: ws.id, product: "NEWS", plan, storeId: null, origin: await origin(NEWSROOM_ORIGIN), returnPath: "/newsroom/billing" });
}

/** The Gituas AI plan, the MCP plan and a credit top-up pack: workspace products with no store. The price comes from prices.ts, never from the caller. */
export async function startAiCheckoutAction(product: "AI" | "MCP" | "CREDITS", plan: string, tenantId?: string): Promise<CheckoutResult> {
  const lang = await getLang();
  const [current, t] = await Promise.all([currentWorkspace(), dict(lang)]);
  if (!current) return { ok: false, error: t.actions.common.signIn };
  // A pay link may name the workspace it pays for: honoured only for a member who may pay there, otherwise refused (never swapped for the current one).
  const ws = tenantId && tenantId !== current.id ? resolvePayWorkspace(await listWorkspaces(), current, tenantId) : current;
  if (!ws) return { ok: false, error: t.nr.team.roles.notAllowed };
  // The newsroom has its own plans and AI budget.
  if (ws.kind === "NEWS" || !can(ws.role, "configure")) return { ok: false, error: t.nr.team.roles.notAllowed };
  if (product !== "AI" && product !== "MCP" && product !== "CREDITS") return { ok: false, error: t.nr.team.roles.notAllowed };
  return startCheckout({ tenantId: ws.id, product, plan, storeId: null, origin: await origin(SHOP_ORIGIN), returnPath: "/app/billing", lang });
}
