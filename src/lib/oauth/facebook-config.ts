// Which Facebook Login for Business configuration a connect uses.
//
// read_insights has not passed Meta App Review yet. Putting it in the normal login configuration would
// show every customer without a role on our app "Feature unavailable" on the Facebook connect screen.
// So there are two configurations:
//   FACEBOOK_LOGIN_CONFIG_ID           today's one, for everybody
//   FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS  the same plus read_insights, used only for the review workspaces:
//                                      the ids in INSIGHTS_REVIEW_TENANTS, and any shop workspace that
//                                      redeemed a test code (Settings > Test code).
// After approval INSIGHTS_FOR_ALL=1 sends everybody to the second one. Without the insights config id
// nothing here changes anything: the connect URL is exactly what it was.

export const INSIGHTS_SCOPE = "read_insights";

type Env = Record<string, string | undefined>;

export interface TenantFacts {
  tenantId: string;
  /** Redeemed a test code (Tenant.unlimited). */
  unlimited: boolean;
  /** Newsroom desks keep their own connect exactly as it is. */
  kind?: string;
}

/** The workspace ids named in INSIGHTS_REVIEW_TENANTS (comma separated). */
export function reviewTenants(env: Env = process.env): string[] {
  return (env.INSIGHTS_REVIEW_TENANTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

export function insightsForAll(env: Env = process.env): boolean {
  return env.INSIGHTS_FOR_ALL === "1";
}

/** Whether the lookup of the workspace's test-code state can matter at all (saves a query for everyone else). */
export function insightsConfigPossible(tenantId: string, env: Env = process.env): boolean {
  return !!env.FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS?.trim() && !insightsForAll(env) && !reviewTenants(env).includes(tenantId);
}

/**
 * The login config id and extra scopes for a Facebook connect. Never the insights config unless its id is set;
 * never a customer's "Feature unavailable".
 */
export function facebookLoginChoice(facts: TenantFacts, env: Env = process.env): { configId?: string; extraScopes: string[]; insights: boolean } {
  const base = env.FACEBOOK_LOGIN_CONFIG_ID?.trim() || undefined;
  const insightsId = env.FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS?.trim() || undefined;
  if (!insightsId) return { configId: base, extraScopes: [], insights: false };
  const listed = reviewTenants(env).includes(facts.tenantId);
  const redeemed = facts.unlimited && facts.kind !== "NEWS";
  if (insightsForAll(env) || listed || redeemed) return { configId: insightsId, extraScopes: [INSIGHTS_SCOPE], insights: true };
  return { configId: base, extraScopes: [], insights: false };
}
