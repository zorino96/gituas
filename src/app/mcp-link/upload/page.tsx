import type { Metadata } from "next";

import { linkProblem, linkShell } from "../shell";
import { mcpEnabled, mcpTenantAllowed } from "@/lib/mcp/flags";
import { peekLink } from "@/lib/mcp/links";
import { UploadClient } from "./upload-client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Personal upload link: the link is the only credential, so no sign-in. A bad, expired or used link shows a plain message and no data. */
export default async function UploadLinkPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const t = typeof sp.t === "string" ? sp.t : "";
  return linkShell(async (lang) => {
    if (!mcpEnabled()) return linkProblem(lang, "invalid");
    const seen = await peekLink(t, "upload");
    if (!seen.ok || !mcpTenantAllowed(seen.link.tenantId)) return linkProblem(lang, seen.ok ? "invalid" : seen.reason);
    return <UploadClient token={t} kind={seen.link.payload.kind === "video" ? "video" : "image"} />;
  });
}
