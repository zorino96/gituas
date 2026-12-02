// MCP kill switch. Off unless MCP_ENABLED=1; MCP_TENANTS (comma-separated workspace ids) limits it to those workspaces for a first test.
export const mcpEnabled = (): boolean => process.env.MCP_ENABLED?.trim() === "1";

export const mcpTenantAllowed = (tenantId: string): boolean => {
  const only = (process.env.MCP_TENANTS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  return only.length === 0 || only.includes(tenantId);
};

/** True while MCP_TENANTS limits the feature to named workspaces (a first test). */
export const mcpAllowlistActive = (): boolean => (process.env.MCP_TENANTS ?? "").split(",").some((x) => x.trim());

/** Personal API keys a workspace may hold at once. */
export const MCP_MAX_KEYS = 5;
