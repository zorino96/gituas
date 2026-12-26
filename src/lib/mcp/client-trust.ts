// Dynamic client registration is open, so any app can call itself "Claude". The consent page uses this to warn when the
// name claims a well-known AI app but the address it returns to does not belong to that app. The same host list tells which
// connections are ChatGPT's (clientFamily), because its directory does not allow payment links in tool results.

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

const onHosts = (host: string, hosts: string[]): boolean => hosts.some((d) => host === d || host.endsWith(`.${d}`));

/** An AI app whose directory has its own rules for what a tool may say. Undefined = every other app. */
export type ClientFamily = "openai";

/**
 * Which app a registered OAuth client belongs to, from the redirect addresses stored when it registered: the sign-in code only ever goes to
 * one of those, so a caller cannot change the answer per request (the client's name and the user agent are never looked at).
 * https on chatgpt.com, openai.com or a host under them is ChatGPT; anything else is undefined.
 */
export function clientFamily(redirectUris: readonly string[]): ClientFamily | undefined {
  const { hosts } = BRANDS.find((b) => b.label === "ChatGPT")!;
  const isOpenAi = redirectUris.some((uri) => {
    const r = hostOf(uri);
    return r?.scheme === "https" && onHosts(r.host, hosts);
  });
  return isOpenAi ? "openai" : undefined;
}

/**
 * True for OpenAI's directory plugin (its scanner, its reviewers, and everybody who adds Gituas from the directory): its OAuth client returns
 * to https://chatgpt.com/connector/oauth/<id>. A person who added Gituas by its address returns to /connector_platform_oauth_redirect, and a
 * client that registered both is not the plugin. Only the plugin gets the strict face (openai-plugin.ts).
 */
export function isOpenAiPlugin(redirectUris: readonly string[]): boolean {
  const paths = redirectUris.flatMap((uri) => {
    try {
      const u = new URL(uri);
      return u.protocol === "https:" && u.hostname === "chatgpt.com" ? [u.pathname] : [];
    } catch {
      return [];
    }
  });
  return paths.some((p) => p.startsWith("/connector/oauth/")) && !paths.includes("/connector_platform_oauth_redirect");
}

/** True when the client registered with an address of Claude's own sites (claude.ai, the desktop and phone apps and Claude Code's account connectors all use it). */
export function isClaudeClient(redirectUris: readonly string[]): boolean {
  return redirectUris.some((uri) => {
    const r = hostOf(uri);
    return r?.scheme === "https" && onHosts(r.host, ["claude.ai", "claude.com"]);
  });
}

/** True when the client registered with Google's connector sign-in address (the Gemini app's custom connected apps use oauth-redirect*.googleusercontent.com). */
export function isGeminiClient(redirectUris: readonly string[]): boolean {
  return redirectUris.some((uri) => {
    const r = hostOf(uri);
    return r?.scheme === "https" && /^oauth-redirect(-[a-z]+)?\.googleusercontent\.com$/.test(r.host);
  });
}

/** The brand a client name imitates when its redirect address is not that brand's; null when nothing looks off. */
export function imitatedBrand(clientName: string, redirectUri: string): string | null {
  const brand = BRANDS.find((b) => b.match.test(clientName));
  if (!brand) return null;
  const r = hostOf(redirectUri);
  if (!r) return brand.label;
  if (r.scheme === "http" && LOOPBACK.has(r.host)) return null;
  if (r.scheme !== "https" && r.scheme !== "http") return brand.schemes.some((s) => r.scheme.startsWith(s)) ? null : brand.label;
  if (r.scheme === "http") return brand.label;
  return onHosts(r.host, brand.hosts) ? null : brand.label;
}
