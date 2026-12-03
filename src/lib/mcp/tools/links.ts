// The link tools of /mcp (Gituas shops only): get_connect_link and get_upload_link. Each hands the person a personal one-time link
// (15 minutes, single use, bound to this person, workspace and purpose): the file or the account login never travels through the AI.
import { z } from "zod";
import type { OAuthProvider } from "@/generated/prisma/client";
import { wrapForModel } from "@/lib/chat/wrap";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { createLink, linkRoom, LINK_TTL_MS } from "@/lib/mcp/links";
import { accountUsage } from "@/lib/oauth/account-limit";
import { can } from "@/lib/newsroom/roles";
import { SITE_ORIGIN } from "@/lib/site/langs";
import type { McpToolDef, McpToolResult } from "@/lib/mcp/tools/types";

const w = mcpWords("en");
const MINUTES = LINK_TTL_MS / 60_000;
const NOT_READ_ONLY = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

const PROVIDERS: Record<string, OAuthProvider> = {
  facebook: "META_FACEBOOK",
  instagram: "META_INSTAGRAM",
  tiktok: "TIKTOK",
  youtube: "YOUTUBE",
};

const refuse = (sentence: string): McpToolResult => ({ text: sentence, isError: true });
export const TOO_MANY_LINKS = "Too many links were asked for in the last hour. Use one you already have, or try again a little later.";

const get_connect_link: McpToolDef = {
  name: "get_connect_link",
  title: "Get account connect link",
  description:
    "Gives the user a personal link (valid 15 minutes, works once) to connect one platform to THIS Gituas workspace: facebook, instagram, tiktok or youtube. The user opens it, signs in to the platform and returns here. The link is single-use and is meant to be shown to the user unchanged. If the plan's account limit is full, no link is made and the limit is told instead.",
  scope: "read",
  inputSchema: { platform: z.enum(["facebook", "instagram", "tiktok", "youtube"]) },
  annotations: NOT_READ_ONLY,
  async run(args, c) {
    if (!can(c.auth.role, "configure")) return refuse("This workspace role may not use this tool.");
    const platform = typeof args.platform === "string" ? args.platform : "";
    const provider = PROVIDERS[platform];
    if (!provider) return refuse("Platform must be facebook, instagram, tiktok or youtube.");
    try {
      const usage = await accountUsage(c.auth.tenantId);
      if (!usage) return refuse("Could not do that right now. Try again in a moment.");
      if (usage.cap != null && (usage.have[provider] ?? 0) >= usage.cap) {
        const data = { platform, limit: usage.cap, connected: usage.have[provider] ?? 0, plans: `${SITE_ORIGIN}/en/pricing` };
        return { text: `${wrapForModel(data, { untrusted: false })}\n${w.refuse.planFull(usage.cap)}` };
      }
      if ((await linkRoom(c.auth.tenantId, "connect")) < 1) return refuse(TOO_MANY_LINKS);
      const link = await createLink({ purpose: "connect", userId: c.auth.userId, tenantId: c.auth.tenantId, payload: { platform, provider } });
      const data = { platform, link: link.url, expiresInMinutes: MINUTES };
      return { text: `${wrapForModel(data, { untrusted: false })}\nGive this link to the user. It works once and expires in ${MINUTES} minutes.` };
    } catch {
      return refuse("Could not make the link right now. Try again in a moment.");
    }
  },
};

const get_upload_link: McpToolDef = {
  name: "get_upload_link",
  title: "Get media upload link",
  description:
    "Gives the user a personal link (valid 15 minutes, works once) to a page where they pick or take ONE picture or video from their phone or computer. The file never passes through this chat. When they are done the page shows a media id; call list_media to see it, then pass it as media_id to post_now or schedule_post. Videos are uploaded only this way. The link is single-use and is meant to be shown to the user unchanged.",
  scope: "post",
  inputSchema: { kind: z.enum(["image", "video"]) },
  annotations: NOT_READ_ONLY,
  async run(args, c) {
    if (!can(c.auth.role, "publish")) return refuse("This workspace role may not use this tool.");
    const kind = args.kind === "video" ? "video" : args.kind === "image" ? "image" : "";
    if (!kind) return refuse("Kind must be image or video.");
    try {
      if ((await linkRoom(c.auth.tenantId, "upload")) < 1) return refuse(TOO_MANY_LINKS);
      const link = await createLink({ purpose: "upload", userId: c.auth.userId, tenantId: c.auth.tenantId, payload: { kind } });
      const data = { kind, link: link.url, expiresInMinutes: MINUTES };
      return { text: `${wrapForModel(data, { untrusted: false })}\nGive this link to the user. It works once and expires in ${MINUTES} minutes.` };
    } catch {
      return refuse("Could not make the link right now. Try again in a moment.");
    }
  },
};

export const linkTools: McpToolDef[] = [get_connect_link, get_upload_link];
