// A crashed page says so here (src/lib/ops/beacon.ts). Open to strangers, so: same origin only, a tiny strict body, a limit per address
// and in all, a key made of a fixed vocabulary, and at most five kinds (so five notices) an hour. The answer is always 204.
import { z } from "zod";

import { clientIp } from "@/lib/client-ip";
import { areaOf, errorName } from "@/lib/ops/beacon";
import { reportFault } from "@/lib/ops/fault";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 200;
const PER_ADDRESS = 3;
const IN_ALL = 60;
const KINDS = 5;
const Body = z.strictObject({ where: z.string().max(60), name: z.string().max(40), server: z.boolean() });

let seen = { hour: 0, all: 0, addresses: new Map<string, number>(), kinds: new Set<string>() };

function sameOrigin(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = headers.get("origin");
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  return !!origin && !!host && URL.canParse(origin) && new URL(origin).host === host;
}

/** The body as text, or null as soon as it is longer than the limit. */
async function smallText(req: Request): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES || !req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

async function take(req: Request): Promise<void> {
  if (!sameOrigin(req.headers)) return;
  const text = await smallText(req);
  if (!text) return;
  const parsed = Body.safeParse(JSON.parse(text));
  if (!parsed.success) return;
  const hour = Math.floor(Date.now() / 3_600_000);
  if (seen.hour !== hour) seen = { hour, all: 0, addresses: new Map(), kinds: new Set() };
  if (seen.all >= IN_ALL) return;
  const address = clientIp(req.headers);
  const used = seen.addresses.get(address) ?? 0;
  if (used >= PER_ADDRESS) return;
  seen.all++;
  seen.addresses.set(address, used + 1);
  const area = areaOf(parsed.data.where);
  const key = `browser ${area} ${parsed.data.server ? "ServerError" : errorName(parsed.data.name)}`;
  if (!seen.kinds.has(key) && seen.kinds.size >= KINDS) return;
  seen.kinds.add(key);
  reportFault({ key, text: `لاپەڕەیەک لای بەکارهێنەر تێکچوو (${area}).` });
}

export async function POST(req: Request): Promise<Response> {
  await take(req).catch(() => undefined);
  return new Response(null, { status: 204 });
}
