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
// that second one changes nothing: the connect URL is exactly what it was.
//
// business_management (the Pages a person reaches only through a business portfolio) has not passed App Review
// either, so it has a third configuration with the same rule:
//   FACEBOOK_LOGIN_CONFIG_ID_BUSINESS  the insights one plus business_management, used only for the workspaces in
//                                      BUSINESS_REVIEW_TENANTS (a test code does NOT open it).
// After approval BUSINESS_FOR_ALL=1 sends everybody to it. Without its id nothing changes for anybody.

export const INSIGHTS_SCOPE = "read_insights";
export const BUSINESS_SCOPE = "business_management";

type Env = Record<string, string | undefined>;

export interface TenantFacts {
  tenantId: string;
  /** Redeemed a test code (Tenant.unlimited). */
  unlimited: boolean;
}

const idList = (value: string | undefined): string[] => (value ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/** The workspace ids named in INSIGHTS_REVIEW_TENANTS (comma separated). */
export function reviewTenants(env: Env = process.env): string[] {
  return idList(env.INSIGHTS_REVIEW_TENANTS);
}

export function insightsForAll(env: Env = process.env): boolean {
  return env.INSIGHTS_FOR_ALL === "1";
}

/** The business config id when this workspace connects through it. Undefined while the id is unset. */
function businessConfigFor(tenantId: string, env: Env): string | undefined {
  const id = env.FACEBOOK_LOGIN_CONFIG_ID_BUSINESS?.trim();
  return id && (env.BUSINESS_FOR_ALL === "1" || idList(env.BUSINESS_REVIEW_TENANTS).includes(tenantId)) ? id : undefined;
}

/** Whether the lookup of the workspace's test-code state can matter at all (saves a query for everyone else). */
export function insightsConfigPossible(tenantId: string, env: Env = process.env): boolean {
  return !!env.FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS?.trim() && !insightsForAll(env) && !reviewTenants(env).includes(tenantId) && !businessConfigFor(tenantId, env);
}

/**
 * The login config id and extra scopes for a Facebook connect. Never the insights or business config unless its id is set;
 * never a customer's "Feature unavailable".
 */
export function facebookLoginChoice(facts: TenantFacts, env: Env = process.env): { configId?: string; extraScopes: string[]; insights: boolean } {
  const businessId = businessConfigFor(facts.tenantId, env);
  // The business config holds read_insights too, so both are asked for.
  if (businessId) return { configId: businessId, extraScopes: [INSIGHTS_SCOPE, BUSINESS_SCOPE], insights: true };
  const base = env.FACEBOOK_LOGIN_CONFIG_ID?.trim() || undefined;
  const insightsId = env.FACEBOOK_LOGIN_CONFIG_ID_INSIGHTS?.trim() || undefined;
  if (!insightsId) return { configId: base, extraScopes: [], insights: false };
  const listed = reviewTenants(env).includes(facts.tenantId);
  const redeemed = facts.unlimited;
  if (insightsForAll(env) || listed || redeemed) return { configId: insightsId, extraScopes: [INSIGHTS_SCOPE], insights: true };
  return { configId: base, extraScopes: [], insights: false };
}
