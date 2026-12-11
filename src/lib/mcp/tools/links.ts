// The link tools of /mcp (Gituas shops only): get_connect_link and get_upload_link. Each hands the person a personal one-time link
// (15 minutes, single use, bound to this person, workspace and purpose): the file or the account login never travels through the AI.
import { z } from "zod";
import type { OAuthProvider } from "@/generated/prisma/client";
import { wrapForModel } from "@/lib/chat/wrap";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { createLink, linkRoom, LINK_TTL_MS } from "@/lib/mcp/links";
import { accountUsage } from "@/lib/oauth/account-limit";
import { can } from "@/lib/workspace/roles";
import { soonEntry, soonNote } from "@/lib/platform/coming-soon";
import { loadSoonFacts } from "@/lib/platform/coming-soon-facts";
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
  whatsapp: "META_WHATSAPP",
};

/**
 * WhatsApp has no plan account limit: account-limit.ts counts only Facebook, Instagram, TikTok and YouTube, because a shop holds
 * ONE WhatsApp number on its store and connecting another replaces it (attachNumber in app/whatsapp/actions.ts). So no cap check.
 */
const UNCAPPED = new Set(["whatsapp"]);

const NL = String.fromCharCode(10);
const refuse = (sentence: string): McpToolResult => ({ text: sentence, isError: true });
const WA_PHONE_NOTE = "Tell the user WhatsApp needs their phone: scan the QR code with the WhatsApp Business app, or use a new number and type the SMS code.";
export const TOO_MANY_LINKS = "Too many links were asked for in the last hour. Use one you already have, or try again a little later.";

/** One personal link to the hub page that lists every platform. Used by get_connect_link (no platform) and by tools that find no account. */
export async function hubLink(a: { tenantId: string; userId: string }): Promise<{ ok: true; text: string; url: string } | { ok: false; sentence: string }> {
  if ((await linkRoom(a.tenantId, "connect")) < 1) return { ok: false, sentence: TOO_MANY_LINKS };
  const link = await createLink({ purpose: "connect", userId: a.userId, tenantId: a.tenantId, payload: {} });
  const data = { platform: "all", link: link.url, expiresInMinutes: MINUTES };
  return { ok: true, url: link.url, text: `${wrapForModel(data, { untrusted: false })}\nGive this ONE link to the user: it lists every platform with a connect button. It expires in ${MINUTES} minutes.` };
}

/** The sentence a tool returns when no account (or not the asked platform) is connected: one line plus the single hub link. */
export async function noAccountText(a: { tenantId: string; userId: string }, platform?: string): Promise<string> {
  const lead = platform ? `${platform} is not connected to this workspace.` : "No account is connected to this workspace yet.";
  try {
    const made = await hubLink(a);
    if (made.ok) return `${lead} Give the user this one link to connect their accounts, then try again.\n${made.text}`;
  } catch {
    /* fall through to the plain sentence */
  }
  return `${lead} Use get_connect_link (no platform) to get one link for connecting accounts.`;
}

const get_connect_link: McpToolDef = {
  name: "get_connect_link",
  title: "Get account connect link",
  description:
    "Gives the user ONE personal link (valid 15 minutes) to a page that lists every platform (facebook, instagram, tiktok, youtube, whatsapp) with a connect button each, for THIS Gituas workspace. Call it with no platform and offer that single link, never one link per platform. The user opens it (signing up or in first if needed), connects what they want and returns here. Optional platform makes a single-use link for just that one platform. Show the link to the user unchanged. If the plan's account limit is full for a given platform, no link is made and the limit is told instead. While TikTok is still reviewing Gituas' login, a new TikTok connection is coming soon: for platform tiktok the tool then says so (with a coming_soon field) instead of giving a link. WhatsApp is connected in the browser with Meta and needs the user's phone: they scan a QR code with the WhatsApp Business app (the number keeps working there), or use a new number and type the SMS code Meta sends; the shop holds one WhatsApp number, so connecting another replaces it.",
  scope: "read",
  inputSchema: { platform: z.enum(["facebook", "instagram", "tiktok", "youtube", "whatsapp"]).optional() },
  annotations: NOT_READ_ONLY,
  async run(args, c) {
    if (!can(c.auth.role, "configure")) return refuse("This workspace role may not use this tool.");
    if (args.platform === undefined || args.platform === null || args.platform === "") {
      try {
        const made = await hubLink(c.auth);
        return made.ok ? { text: made.text } : refuse(made.sentence);
      } catch {
        return refuse("Could not make the link right now. Try again in a moment.");
      }
    }
    const platform = typeof args.platform === "string" ? args.platform : "";
    const provider = PROVIDERS[platform];
    if (!provider) return refuse("Platform must be facebook, instagram, tiktok, youtube or whatsapp.");
    try {
      // A new TikTok connection only goes through the sandbox app while TikTok reviews the login: say it is coming soon instead of a link that cannot finish.
      if (platform === "tiktok") {
        const soon = soonNote("tiktok_connect", "en", process.env, await loadSoonFacts(c.auth.tenantId));
        if (soon) return { text: wrapForModel({ platform, link: null, coming_soon: soonEntry("tiktok_connect") }, { untrusted: false }) + NL + soon };
      }
      const usage = UNCAPPED.has(platform) ? { cap: null, have: {} as Record<string, number> } : await accountUsage(c.auth.tenantId);
      if (!usage) return refuse("Could not do that right now. Try again in a moment.");
      if (usage.cap != null && (usage.have[provider] ?? 0) >= usage.cap) {
        const data = { platform, limit: usage.cap, connected: usage.have[provider] ?? 0, plans: `${SITE_ORIGIN}/en/pricing` };
        return { text: `${wrapForModel(data, { untrusted: false })}\n${w.refuse.planFull(usage.cap)}` };
      }
      if ((await linkRoom(c.auth.tenantId, "connect")) < 1) return refuse(TOO_MANY_LINKS);
      const link = await createLink({ purpose: "connect", userId: c.auth.userId, tenantId: c.auth.tenantId, payload: { platform, provider } });
      const ytSoon = platform === "youtube" ? soonNote("youtube_public") : "";
      const waNote = platform === "whatsapp" ? " " + WA_PHONE_NOTE : "";
      const data = { platform, link: link.url, expiresInMinutes: MINUTES, ...(ytSoon ? { coming_soon: soonEntry("youtube_public") } : {}) };
      return { text: `${wrapForModel(data, { untrusted: false })}\nGive this link to the user. It works once and expires in ${MINUTES} minutes.${ytSoon ? " " + ytSoon : ""}${waNote}` };
    } catch {
      return refuse("Could not make the link right now. Try again in a moment.");
    }
  },
};

const get_upload_link: McpToolDef = {
  name: "get_upload_link",
  title: "Get media upload link",
  description:
    "Gives the user a personal link (valid 15 minutes, works once) to a page where they pick or take ONE picture or video from their phone or computer. The file never passes through this chat. When they are done the page shows a media id; call list_media to see it, then pass it as media_id to post_now or schedule_post (for a carousel, ask for one link per file and pass all the ids as media_ids, 2 to 10, in order). Videos are uploaded only this way. The link is single-use and is meant to be shown to the user unchanged. An app that can run code and already has the file on the user's computer may upload it itself with the token t from the link (no browser needed): 1) POST https://gituas.com/api/mcp/upload with JSON {\"t\": t, \"step\": \"presign\", \"contentType\": \"video/mp4\" (or image/jpeg, image/png, image/webp, video/quicktime), \"size\": bytes} returns uploadUrl; 2) PUT the file bytes to uploadUrl with that same Content-Type header; 3) POST {\"t\": t, \"step\": \"complete\"} returns mediaId.",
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
