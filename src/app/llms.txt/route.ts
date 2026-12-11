import { llmsTxt } from "@/lib/site/llms";

export const dynamic = "force-dynamic";

export function GET() {
  const body = llmsTxt();
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600, s-maxage=3600" } });
}
