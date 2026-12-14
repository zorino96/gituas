// Token primitives for the Gituas MCP server (OAuth 2.1 + personal API keys).
// Only SHA-256 hex digests are ever stored; raw values are shown once and never logged.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const MCP_SCOPES = ["read", "post", "reply", "message"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

/** 256-bit random token, base64url (43 chars). Optional prefix, e.g. "gk_". */
export function randomToken(prefix = ""): string {
  return prefix + randomBytes(32).toString("base64url");
}

export function sha256hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Constant-time string compare; false on length mismatch. */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}

/** Constant-time compare of a raw token against a stored SHA-256 hex hash. */
export function tokenMatchesHash(raw: string, storedHash: string): boolean {
  return safeEqual(sha256hex(raw), storedHash);
}

/** RFC 7636 S256: BASE64URL(SHA256(verifier)). */
export function pkceS256Challenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;
const CHALLENGE = /^[A-Za-z0-9\-_]{43}$/;

export function isValidChallenge(challenge: string): boolean {
  return CHALLENGE.test(challenge);
}

/** True when the verifier is well formed and its S256 digest equals the challenge. */
export function pkceS256Verify(verifier: string, challenge: string): boolean {
  if (!VERIFIER.test(verifier) || !isValidChallenge(challenge)) return false;
  return safeEqual(pkceS256Challenge(verifier), challenge);
}

/** Space or comma separated scopes -> known scopes only, deduplicated, in canonical order. */
export function parseScopes(input: string | string[] | null | undefined): McpScope[] {
  const parts = Array.isArray(input) ? input : (input ?? "").split(/[\s,]+/);
  const set = new Set(parts.map((p) => p.trim()).filter(Boolean));
  return MCP_SCOPES.filter((s) => set.has(s));
}

export function formatScopes(scopes: readonly string[]): string {
  return parseScopes([...scopes]).join(" ");
}

/**
 * Standard OpenID Connect scopes some clients (ChatGPT, OpenCode) add to every authorization request. Gituas is not an
 * identity provider, so they grant nothing and are ignored rather than refused; every other unknown scope is still an error.
 */
const IGNORED_SCOPES: readonly string[] = ["openid", "email", "profile", "offline_access"];

/** True when every requested scope is known or an ignorable OpenID one (no silent dropping of typos). */
export function allScopesKnown(input: string | null | undefined): boolean {
  const parts = (input ?? "").split(/[\s,]+/).filter(Boolean);
  return parts.every((p) => (MCP_SCOPES as readonly string[]).includes(p) || IGNORED_SCOPES.includes(p));
}

/** The scopes a request asks for: the known ones it names, or all of them when it names none (an empty or OpenID-only scope). */
export function requestedScopes(input: string | null | undefined): McpScope[] {
  const asked = parseScopes(input);
  return asked.length > 0 ? asked : [...MCP_SCOPES];
}

export function hasScope(granted: readonly string[], needed: McpScope): boolean {
  return granted.includes(needed);
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
// App custom scheme, e.g. "claude://callback" or "com.example.app:/cb" (RFC 8252 section 7.1).
const CUSTOM_SCHEME = /^[a-z][a-z0-9+.-]{2,}$/;
const FORBIDDEN_SCHEMES = new Set([
  "javascript", "data", "vbscript", "file", "blob", "about", "ftp", "ws", "wss", "chrome", "intent",
]);

/**
 * Registration-time check of one redirect URI: https, or http on localhost/127.0.0.1/[::1],
 * or an app custom scheme. No fragments, no credentials, no dangerous schemes.
 */
export function isValidRedirectUri(uri: string): boolean {
  if (typeof uri !== "string" || uri.length === 0 || uri.length > 2048) return false;
  if (/[\s\x00-\x1f]/.test(uri)) return false;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash || uri.includes("#")) return false;
  if (u.username || u.password) return false;
  const scheme = u.protocol.slice(0, -1).toLowerCase();
  if (scheme === "https") return u.hostname.length > 0;
  if (scheme === "http") return LOCAL_HOSTS.has(u.hostname.toLowerCase());
  if (FORBIDDEN_SCHEMES.has(scheme)) return false;
  return CUSTOM_SCHEME.test(scheme);
}

/** An address on the person's own computer without its port, or null for any other address. */
function loopbackWithoutPort(uri: string): string | null {
  if (!isValidRedirectUri(uri)) return null;
  const u = new URL(uri);
  if (u.protocol !== "http:") return null;
  u.port = "";
  return u.href;
}

/**
 * Authorize-time check: the redirect_uri must exactly equal a registered one. The one exception is RFC 8252 section 7.3: for an address on the person's own
 * computer any port is allowed, because a desktop or terminal app (Antigravity, OpenCode, Codex) takes a free port at every sign-in. Host and path still match.
 */
export function redirectUriRegistered(uri: string, registered: readonly string[]): boolean {
  if (registered.some((r) => safeEqual(r, uri))) return true;
  const local = loopbackWithoutPort(uri);
  return local !== null && registered.some((r) => loopbackWithoutPort(r) === local);
}
