// Deep links and /start payloads. Pure, no network (the QR picture is made elsewhere).

// Telegram: payload up to 64 chars of A-Z a-z 0-9 _ -
const PAYLOAD = /^[A-Za-z0-9_-]{1,64}$/;
const USERNAME = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;

export function botLink(username: string, payload?: string | null): string {
  const u = String(username ?? "").replace(/^@/, "").trim();
  const base = `https://t.me/${u}`;
  return payload && PAYLOAD.test(payload) ? `${base}?start=${payload}` : base;
}

export function isBotUsername(u: string): boolean {
  return USERNAME.test(String(u ?? "").replace(/^@/, ""));
}

// Product ids are cuids (25 chars, a-z0-9), so "p_<id>" is 27 chars. Null when an id cannot fit a payload.
export function productPayload(productId: string): string | null {
  const id = String(productId ?? "");
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
  const p = `p_${id}`;
  return p.length <= 64 ? p : null;
}

export type StartPayload = { kind: "product"; id: string } | { kind: "ref"; value: string };

// Accepts the bare payload or the whole "/start <payload>" text.
export function parseStartPayload(raw: string | null | undefined): StartPayload | null {
  let s = String(raw ?? "").trim();
  const cmd = s.match(/^\/start(?:@\w+)?(?:\s+(.*))?$/i);
  if (cmd) s = (cmd[1] ?? "").trim();
  if (!PAYLOAD.test(s)) return null;
  const p = s.match(/^p_([A-Za-z0-9_-]+)$/);
  if (p) return { kind: "product", id: p[1] };
  return { kind: "ref", value: s };
}
