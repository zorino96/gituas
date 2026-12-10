import { head } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Serves merchant media from our own domain.
 *
 * TikTok's Direct Post pulls the video from a URL, and only from a URL prefix
 * verified in the TikTok portal (the origin is the one publish-core.ts builds
 * media URLs on). Files live in
 * Vercel Blob on another host, so TikTok is given `/m/<blob path>` and this
 * route streams the bytes through. Only paths under `merchant/` are served;
 * anything else is a 404, so the route cannot be used to read other blobs.
 * Range requests are forwarded, because video fetchers use them.
 */
async function serve(req: Request, ctx: { params: Promise<{ key: string[] }> }, method: "GET" | "HEAD"): Promise<Response> {
  const { key } = await ctx.params;
  const pathname = key.map(decodeURIComponent).join("/");
  if (!pathname.startsWith("merchant/") || /\.\.|%|\\|\/\//.test(pathname)) {
    return new Response("Not found", { status: 404 });
  }

  let url: string;
  try {
    url = (await head(pathname)).url;
  } catch {
    return new Response("Not found", { status: 404 });
  }

  const range = req.headers.get("range");
  // A stalled storage read must not hold the request (the route has 60 s in all, the signal also covers the streamed body); a HEAD asks storage for headers only, so no body is left open.
  let upstream: Response;
  try {
    upstream = await fetch(url, { method, headers: range ? { range } : {}, signal: AbortSignal.timeout(55_000) });
  } catch {
    return new Response("Bad gateway", { status: 502 });
  }
  if (!upstream.ok && upstream.status !== 206) {
    await upstream.body?.cancel().catch(() => undefined);
    return new Response("Not found", { status: 404 });
  }

  const headers = new Headers();
  for (const h of ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  if (!headers.has("accept-ranges")) headers.set("accept-ranges", "bytes");
  headers.set("cache-control", "public, max-age=3600");
  headers.set("x-content-type-options", "nosniff");
  if (new URL(req.url).searchParams.get("download") === "1") headers.set("content-disposition", `attachment; filename="${pathname.split("/").pop()}"`);
  if (method === "HEAD") {
    await upstream.body?.cancel().catch(() => undefined);
    return new Response(null, { status: upstream.status, headers });
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}

export function GET(req: Request, ctx: { params: Promise<{ key: string[] }> }): Promise<Response> {
  return serve(req, ctx, "GET");
}

export function HEAD(req: Request, ctx: { params: Promise<{ key: string[] }> }): Promise<Response> {
  return serve(req, ctx, "HEAD");
}
