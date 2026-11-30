import { NextRequest } from "next/server";

import { handlers } from "@/auth";
import { publicUrl } from "@/lib/hosts";

// Auth.js builds its own addresses (Google/GitHub callback, redirects) from req.url. Self-hosted,
// that is the local listen address, so hand it the address the person actually used.
function withPublicUrl(req: NextRequest): NextRequest {
  const url = publicUrl(req);
  return url.href === req.url ? req : new NextRequest(url, req);
}

export const GET = (req: NextRequest) => handlers.GET(withPublicUrl(req));
export const POST = (req: NextRequest) => handlers.POST(withPublicUrl(req));
