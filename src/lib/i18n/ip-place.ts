// Whether a visitor's internet address is registered in Iraq. Used to choose a first language, and noted once, as this one word, on a new
// workspace (Tenant.region, src/lib/workspace/birth.ts). The address itself is never stored or sent anywhere.
// A VPN or a private relay shows its own country, so this is a good guess. The one rule that hangs on it: a workspace opened outside Iraq tells buyers an AI answers (src/lib/shop/ai-notice.ts).

import { IRAQ_V4, IRAQ_V6 } from "./iraq-ranges";

export type IpPlace = "iraq" | "outside" | "unknown";

/** A dotted IPv4 address as a number, or null. */
function v4(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) < 256)) return null;
  return parts.reduce((n, p) => n * 256 + Number(p), 0);
}

/** The first 48 bits of an IPv6 address as a number (every Iraqi block is /48 or larger), or null. */
function v6Head(ip: string): number | null {
  if (!/^[0-9a-f:]+$/i.test(ip) || !ip.includes(":")) return null;
  const [head, tail] = ip.split("::");
  const groups = head ? head.split(":") : [];
  if (tail === undefined && groups.length !== 8) return null;
  const at = (i: number) => parseInt(groups[i] || "0", 16);
  return (at(0) * 65536 + at(1)) * 65536 + at(2);
}

const V6_RANGES = IRAQ_V6.map((block) => {
  const [address, bits] = block.split("/");
  return [v6Head(address) ?? 0, 2 ** (48 - Number(bits))] as const;
});

const within = (n: number, ranges: readonly (readonly [number, number])[]) => ranges.some(([first, count]) => n >= first && n < first + count);

const PRIVATE_V4: readonly (readonly [number, number])[] = [
  [0, 2 ** 24], // 0.0.0.0/8
  [10 * 2 ** 24, 2 ** 24], // 10.0.0.0/8
  [100 * 2 ** 24 + 64 * 65536, 2 ** 22], // 100.64.0.0/10
  [127 * 2 ** 24, 2 ** 24], // 127.0.0.0/8
  [169 * 2 ** 24 + 254 * 65536, 65536], // 169.254.0.0/16
  [172 * 2 ** 24 + 16 * 65536, 2 ** 20], // 172.16.0.0/12
  [192 * 2 ** 24 + 168 * 65536, 65536], // 192.168.0.0/16
];

/** Iraq, somewhere else, or unknown (no address, a local one, or something we cannot read). */
export function ipPlace(address: string | null | undefined): IpPlace {
  const ip = (address ?? "").trim().replace(/^::ffff:(?=\d+\.)/i, "");
  const four = v4(ip);
  if (four !== null) return within(four, PRIVATE_V4) ? "unknown" : within(four, IRAQ_V4) ? "iraq" : "outside";
  const six = v6Head(ip);
  // Public IPv6 addresses are 2000::/3; the rest are local.
  if (six === null || six < 0x2000 * 2 ** 32 || six >= 0x4000 * 2 ** 32) return "unknown";
  return within(six, V6_RANGES) ? "iraq" : "outside";
}
