import { llmsFullTxt } from "@/lib/site/llms";

export const dynamic = "force-dynamic";

export function GET() {
  return new Response(llmsFullTxt(), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600, s-maxage=3600" } });
}
