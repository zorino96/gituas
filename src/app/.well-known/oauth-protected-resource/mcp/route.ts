import { json, preflight } from "@/lib/mcp/http";
import { protectedResourceMetadata } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";
export const OPTIONS = preflight;
export const GET = () => json(protectedResourceMetadata(), 200, { "cache-control": "public, max-age=300" });
