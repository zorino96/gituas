// Dynamic client registration is open, so any app can call itself "Claude". The consent page uses this to warn when the
// name claims a well-known AI app but the address it returns to does not belong to that app.

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** Known app names (lowercase fragment) and the hosts (or app schemes) that really belong to them. */
const BRANDS: { label: string; match: RegExp; hosts: string[]; schemes: string[] }[] = [
  { label: "Claude", match: /claude|anthropic/i, hosts: ["claude.ai", "claude.com", "anthropic.com"], schemes: ["claude", "claude-desktop"] },
  { label: "ChatGPT", match: /chatgpt|openai|\bgpt\b/i, hosts: ["chatgpt.com", "openai.com"], schemes: ["chatgpt"] },
  { label: "Gemini", match: /gemini/i, hosts: ["gemini.google.com"], schemes: ["gemini"] },
  { label: "Cursor", match: /cursor/i, hosts: ["cursor.com"], schemes: ["cursor"] },
];

const hostOf = (uri: string): { scheme: string; host: string } | null => {
  try {
    const u = new URL(uri);
    return { scheme: u.protocol.replace(/:$/, "").toLowerCase(), host: u.hostname.toLowerCase() };
  } catch {
    return null;
  }
};

/** The brand a client name imitates when its redirect address is not that brand's; null when nothing looks off. */
export function imitatedBrand(clientName: string, redirectUri: string): string | null {
  const brand = BRANDS.find((b) => b.match.test(clientName));
  if (!brand) return null;
  const r = hostOf(redirectUri);
  if (!r) return brand.label;
  if (r.scheme === "http" && LOOPBACK.has(r.host)) return null;
  if (r.scheme !== "https" && r.scheme !== "http") return brand.schemes.some((s) => r.scheme.startsWith(s)) ? null : brand.label;
  if (r.scheme === "http") return brand.label;
  return brand.hosts.some((d) => r.host === d || r.host.endsWith(`.${d}`)) ? null : brand.label;
}
