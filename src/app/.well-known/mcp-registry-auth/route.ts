// Proof for the official MCP Registry (registry.modelcontextprotocol.io) that
// gituas.com owns the "com.gituas/*" server names. Public key only; the
// private key stays with the owner (~/.gituas-secrets/mcp-registry-key.pem).
const RECORD = "v=MCPv1; k=ed25519; p=JMB/CnXs7LVwn+AGqYOsyfQpmYK6zJGiHiwVd+rIYl4=";

export function GET() {
  return new Response(RECORD, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
