// The read tools of /mcp (Gituas shops only): list_accounts, list_scheduled_posts, list_comments, list_conversations (+ id),
// get_insights, get_tiktok_boost_brief, list_media, get_plan. Six wrap the chat's own read tools, so the arguments and the shaping of what the model reads are the
// chat's, not a copy: the input schema is the chat tool's own, the result is the chat tool's `data` (names, no tokens, no ids the
// chat hides) wrapped by wrapForModel (strangers' words marked as data, cut to about 20 KB). They run inside withActor (server.ts),
// so they read the token's workspace and nothing else. Nothing here changes anything.
import { z } from "zod";
import { loadAccountLists } from "@/app/app/data";
import { READ_TOOLS } from "@/lib/chat/tools/reads";
import { ToolRefusal, type ReadTool, type ToolCtx } from "@/lib/chat/types";
import { wrapForModel } from "@/lib/chat/wrap";
import { db } from "@/lib/db";
import { parsePage } from "@/lib/merchant/chat-pages";
import { accountUsage } from "@/lib/oauth/account-limit";
import { planLine, planSentence, readPlan } from "@/lib/mcp/limits";
import { PLANS_PAGE } from "@/lib/mcp/plan-voice";
import { noAccountText } from "@/lib/mcp/tools/links";
import { pluginText } from "@/lib/mcp/openai-plugin";
import { appData, appWords, mcpSentence } from "@/lib/mcp/tools/sentences";
import { can } from "@/lib/workspace/roles";
import { roleMayUse } from "@/lib/workspace/tool-access";
import { soonNote, soonSentence } from "@/lib/platform/coming-soon";
import { toolText } from "@/lib/mcp/tools/text";
import { GEMINI_FILE_RULE, geminiWaits, OLD_MEDIA_NOTE, OPENAI_REFRESH_HINT } from "@/lib/mcp/file-hints";
import type { McpToolCtx, McpToolDef, McpToolResult } from "@/lib/mcp/tools/types";
import { telegramAccountEntry, withTelegramRefresh } from "@/lib/mcp/telegram-hints";
import { telegramEnabledFor } from "@/lib/telegram/flag";

/** The most characters of one result (about 20 KB). */
export const MCP_RESULT_CHARS = 20_000;
/** A read must be finished within this time (the route's own limit is longer). */
const READ_BUDGET_MS = 25_000;
export const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
/** Reads the platforms live (Meta, Google), read only. Still a bounded private account, so not "open world" (ChatGPT directory definition). */
export const READ_LIVE = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;

function chatTool(name: string): ReadTool {
  const t = READ_TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(`mcp reads: chat tool missing: ${name}`);
  return t;
}

/** The field shapes of a chat tool's (strict, object) schema, to hand to the MCP SDK unchanged. */
export function shapeOf(tool: ReadTool): Record<string, z.ZodType> {
  return (tool.schema as unknown as z.ZodObject<Record<string, z.ZodType>>).shape;
}

/** The context a chat read tool is given: the token's person and workspace, a shop, English, no thread. */
function chatCtx(c: McpToolCtx): ToolCtx {
  return {
    tenantId: c.auth.tenantId,
    userId: c.auth.userId,
    role: c.auth.role,
    kind: "shop",
    lang: "en",
    threadId: "mcp",
    attachments: [],
    review: false,
    deadline: Date.now() + READ_BUDGET_MS,
    // ChatGPT's directory plugin: a read hears no voice note (so it writes and charges nothing) and hands out no file link.
    ...(c.auth.plugin ? { hearVoice: false, mediaLinks: false } : {}),
  };
}

export function out(data: unknown, sentence: string, untrusted: boolean): McpToolResult {
  return { text: `${wrapForModel(data, { untrusted, maxChars: MCP_RESULT_CHARS })}\n${sentence}` };
}
export const refuse = (sentence: string): McpToolResult => ({ text: sentence, isError: true });

/** Runs a chat read tool for the caller. A refusal is told plainly; anything else gives a generic sentence (no internals). */
export async function runChat(tool: ReadTool, args: unknown, c: McpToolCtx, sentence: ((data: unknown) => string) | null, extend?: (data: unknown) => Promise<unknown>, extra?: Partial<ToolCtx>): Promise<McpToolResult> {
  if (!roleMayUse(c.auth.role, tool)) return refuse("This workspace role may not use this tool.");
  const ctx = { ...chatCtx(c), ...extra };
  try {
    const parsed = tool.schema.safeParse(args);
    if (!parsed.success) return refuse("Those arguments do not fit this tool. Check the argument names and values and try again.");
    const r = await tool.run(ctx, parsed.data);
    const untrusted = typeof tool.untrusted === "function" ? tool.untrusted(ctx) : !!tool.untrusted;
    // A part the MCP adds to the chat's data (the WhatsApp section of get_insights); it never fails the read.
    const data = extend ? await extend(r.data).catch(() => r.data) : r.data;
    // The chat's notes name its own tools and Connect button: said as what an AI app can do (sentences.ts).
    const words = c.auth.plugin ? (text: string) => pluginText(appWords(text)) : appWords;
    return out(appData(data, words), r.note ? appWords(r.note) : sentence ? sentence(data) : "", untrusted);
  } catch (e) {
    if (e instanceof ToolRefusal) return refuse(mcpSentence(e.message));
    return refuse("Could not read that right now. Try again in a moment.");
  }
}

/** "3 comments." from the result's own count when it has one. */
const countOf = (data: unknown, key: string): number => {
  const v = data && typeof data === "object" ? (data as Record<string, unknown>)[key] : undefined;
  return Array.isArray(v) ? v.length : 0;
};
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------------------------------------------------

const PLATFORMS = [
  ["META_FACEBOOK", "facebook"],
  ["META_INSTAGRAM", "instagram"],
  ["TIKTOK", "tiktok"],
  ["YOUTUBE", "youtube"],
] as const;

/** WhatsApp's own answer about the business account's payment method, in three words. A slow or refused answer is "unknown", never "missing". */
async function paymentMethodOf(tenantId: string): Promise<"missing" | "present" | "unknown"> {
  try {
    const { paymentStatusOf } = await import("@/lib/whatsapp/billing-core");
    const r = await Promise.race([paymentStatusOf(tenantId), new Promise<null>((resolve) => setTimeout(() => resolve(null), 4_000))]);
    if (!r || !r.ok || r.missing === null) return "unknown";
    return r.missing ? "missing" : "present";
  } catch {
    return "unknown";
  }
}

const list_accounts: McpToolDef = {
  name: "list_accounts",
  title: "List connected accounts",
  description: toolText("list_accounts"),
  scope: "read",
  inputSchema: {},
  annotations: READ_ONLY,
  async run(_args, c) {
    if (!can(c.auth.role, "read")) return refuse("This workspace role may not use this tool.");
    try {
      const [lists, usage, wa] = await Promise.all([
        loadAccountLists(c.auth.tenantId),
        accountUsage(c.auth.tenantId),
        db.store.findFirst({ where: { tenantId: c.auth.tenantId, waPhoneNumberId: { not: null } }, select: { id: true } }),
      ]);
      const platforms: Record<string, unknown> = {};
      let total = 0;
      for (const [provider, key] of PLATFORMS) {
        // The id (the platform's own public account id, never a token) is what post_now / schedule_post take as facebook_account / instagram_account.
        const names = lists[provider].slice(0, 25).map((a) => ({ id: a.id, name: a.name }));
        total += lists[provider].length;
        platforms[key] = { connected: usage?.have[provider] ?? lists[provider].length, allowed: usage?.cap ?? null, accounts: names };
      }
      // Only yes or no for WhatsApp: never the number, its ids or its token. payment_method (G-32): "missing" = WhatsApp reports no payment method, "present", or "unknown".
      const data = { platforms, whatsapp: { connected: !!wa, ...(wa ? { payment_method: await paymentMethodOf(c.auth.tenantId) } : {}) } };
      // One line about the plan so the AI app knows early; if it cannot be read the line is left out (it never fails this tool).
      const plan = await readPlan(c.auth.tenantId);
      const planText = plan ? `
${planLine(plan, c.auth.client)}` : "";
      // Telegram (flag on for this workspace only): its own key, and the one-time refresh sentence for a connection that predates the tools. Flag off: nothing added.
      const tgOn = telegramEnabledFor(c.auth.tenantId);
      if (tgOn) Object.assign(data, { telegram: await telegramAccountEntry(c.auth.tenantId) });
      const tgNote = (r: McpToolResult) => (tgOn ? withTelegramRefresh(r, c.auth.client) : r);
      if (!total && !wa) {
        // Nothing connected: say so and hand over the ONE link to the page that lists every platform.
        return tgNote(out(data, `${await noAccountText({ tenantId: c.auth.tenantId, userId: c.auth.userId })}${planText}`, false));
      }
      return tgNote(out(data, `${plural(total, "account")} connected.${planText}`, false));
    } catch {
      return refuse("Could not read that right now. Try again in a moment.");
    }
  },
};

const scheduled = chatTool("list_scheduled_posts");
const list_scheduled_posts: McpToolDef = {
  name: "list_scheduled_posts",
  title: "List scheduled posts",
  description: toolText("list_scheduled_posts"),
  scope: "read",
  inputSchema: shapeOf(scheduled),
  annotations: READ_ONLY,
  run: (args, c) => runChat(scheduled, args, c, (d) => `${plural(countOf(d, "posts"), "scheduled post")}.`),
};

const comments = chatTool("list_comments");
const list_comments: McpToolDef = {
  name: "list_comments",
  title: "Read comments",
  description: toolText("list_comments"),
  scope: "read",
  inputSchema: shapeOf(comments),
  annotations: READ_LIVE,
  run: (args, c) => runChat(comments, args, c, (d) => `${plural(countOf(d, "comments"), "comment")}.`),
};

/** How to read on, said in the result: it reaches every connection at once, also one that keeps an older tool list. */
function olderSentence(data: unknown): string {
  const next = (data as { next_page?: string | Record<string, string> } | null)?.next_page;
  if (!next) return "";
  const how =
    typeof next === "string"
      ? `id set to "${next}"`
      : Object.keys(next)
          .map((k) => `id set to ${/^\w+$/.test(k) ? `next_page.${k}` : `next_page["${k}"]`}`)
          .join(", and once more with ");
  return ` To read the older chats call list_conversations again with ${how} (same platform and the same unanswered value).`;
}

const conversations = chatTool("list_conversations");
const conversation = chatTool("get_conversation");
const idArg = z.string().trim().min(1).max(200).optional();
const list_conversations: McpToolDef = {
  name: "list_conversations",
  title: "Read conversations",
  description: toolText("list_conversations"),
  scope: "read",
  inputSchema: { ...shapeOf(conversations), id: idArg },
  annotations: READ_LIVE,
  async run(args, c) {
    const { id, ...rest } = args as { id?: string } & Record<string, unknown>;
    // `id` is a chat, or a next_page value of an earlier result. The tool's schema and description stay as they are: the result says it.
    const at = id?.startsWith("older:") ? parsePage(id) : undefined;
    if (at === null) return refuse("Pass next_page exactly as list_conversations gave it, or leave id out to start from the newest chats.");
    if (id && !at) return runChat(conversation, { id, platform: rest.platform }, c, () => "Conversation opened.");
    return runChat(conversations, at ? { ...rest, platform: at.platform } : rest, c, (d) => `${plural(countOf(d, "conversations"), "conversation")}.${olderSentence(d)}`, undefined, { chatPages: { at } });
  },
};

const insights = chatTool("get_insights");
const get_insights: McpToolDef = {
  name: "get_insights",
  title: "Get shop insights",
  description: toolText("get_insights"),
  scope: "read",
  inputSchema: shapeOf(insights),
  annotations: READ_LIVE,
  run: (args, c) =>
    runChat(
      insights,
      args,
      c,
      (d) => (d && typeof d === "object" && (d as Record<string, unknown>).facebook_page_stats === "coming_soon" ? `Insights read. ${soonSentence("facebook_insights")}` : "Insights read."),
      async (d) => {
        if (!d || typeof d !== "object") return d;
        const wa = await db.store.findFirst({ where: { tenantId: c.auth.tenantId, waPhoneNumberId: { not: null } }, select: { id: true } });
        if (!wa) return d;
        const [payment, notices] = await Promise.all([
          paymentMethodOf(c.auth.tenantId),
          import("@/lib/orders/notice").then((m) => m.getNoticeSettings(c.auth.tenantId)).then((n) => n.settings.enabled, () => null),
        ]);
        return { ...(d as Record<string, unknown>), whatsapp: { connected: true, payment_method: payment, ...(notices === null ? {} : { order_notices: notices ? "on" : "off" }) } };
      },
    ),
};

const tiktokBrief = chatTool("get_tiktok_boost_brief");
const BRIEF_NEXT_CREATE = "Gituas created nothing at TikTok yet and no ad money was spent. The owner can have it created PAUSED on the Boost page of the Gituas app (create_in_app). It is switched on only by the owner in TikTok Ads Manager.";

/** The chat's `next` step talks to the chat (a tool that creates the campaign, a button on its screen): /mcp has neither. */
async function briefForApps(data: unknown): Promise<unknown> {
  if (!data || typeof data !== "object" || !("next" in data) || typeof data.next !== "string") return data;
  // pick_places replaces the next step: nothing to create yet.
  const create = "create_in_app" in data && !("pick_places" in data && data.pick_places);
  return { ...data, next: create ? BRIEF_NEXT_CREATE : data.next.replace(" (the button is on the screen)", "") };
}
const get_tiktok_boost_brief: McpToolDef = {
  name: "get_tiktok_boost_brief",
  title: "TikTok boost plan",
  description: toolText("get_tiktok_boost_brief"),
  scope: "read",
  inputSchema: shapeOf(tiktokBrief),
  annotations: READ_ONLY,
  async run(args, c) {
    const r = await runChat(tiktokBrief, args, c, (d) =>
      d && typeof d === "object" && "goal" in d
        ? "pick_places" in d && d.pick_places
          ? `TikTok boost plan ready. Nothing was created at TikTok. ${String(d.pick_places)}`
          : "create_in_app" in d
          ? `TikTok boost plan ready. Nothing was created at TikTok. The owner can create it paused in Gituas: ${String((d as { create_in_app: unknown }).create_in_app)}`
          : `TikTok boost plan ready. Nothing was created at TikTok. ${soonNote("tiktok_ads_create")}`.trim()
        : `${plural(countOf(d, "posts"), "TikTok post")}.`, briefForApps);
    // ChatGPT's directory allows no upgrade talk: the day's limit is told as it is.
    return r.isError && c.auth.client === "openai" ? { ...r, text: r.text.replace(" or upgrade the plan", "") } : r;
  },
};

const list_media: McpToolDef = {
  name: "list_media",
  title: "List uploaded media",
  description: toolText("list_media"),
  scope: "read",
  inputSchema: {},
  annotations: READ_ONLY,
  async run(_args, c) {
    if (!can(c.auth.role, "read")) return refuse("This workspace role may not use this tool.");
    try {
      // Only this workspace's own uploads; the address and path stay inside Gituas.
      const rows = await db.mcpMedia.findMany({
        where: { tenantId: c.auth.tenantId },
        orderBy: { createdAt: "desc" },
        take: 25,
        select: { id: true, kind: true, createdAt: true },
      });
      const media = rows.map((m) => ({ id: m.id, kind: m.kind, uploaded: m.createdAt.toISOString() }));
      // A full page may not be all of them: the true total is counted then.
      const total = rows.length < 25 ? rows.length : await db.mcpMedia.count({ where: { tenantId: c.auth.tenantId } }).catch(() => null);
      const older = total === null ? " These are the newest ones; older files may exist." : total > media.length ? ` These are the newest ${media.length} of ${total} files: the older ones are not listed, so upload a file again to use it.` : "";
      const note = media.length ? `${older} ${OLD_MEDIA_NOTE}` : "";
      // For ChatGPT the refresh step comes BEFORE the list (a model reads the start of a result first); for Gemini it stays at the end.
      const refresh = geminiWaits(c.auth) ? ` ${GEMINI_FILE_RULE}` : "";
      const listed = out({ count: media.length, ...(total !== null && total > media.length ? { total } : {}), media }, `${plural(media.length, "uploaded file")}.${note}${refresh}`, false);
      return c.auth.client === "openai" ? { ...listed, text: `${OPENAI_REFRESH_HINT}\n${listed.text}` } : listed;
    } catch {
      return refuse("Could not read that right now. Try again in a moment.");
    }
  },
};

const get_plan: McpToolDef = {
  name: "get_plan",
  title: "Plan and usage",
  description: toolText("get_plan"),
  scope: "read",
  inputSchema: {},
  annotations: READ_ONLY,
  async run(_args, c) {
    if (!can(c.auth.role, "read")) return refuse("This workspace role may not use this tool.");
    const p = await readPlan(c.auth.tenantId);
    if (!p) return refuse("Could not read that right now. Try again in a moment.");
    const data = {
      plan: p.plan,
      unlimited: p.unlimited,
      paid_until: p.paidUntil,
      ...(p.lapsed ? { lapsed: { plan: p.lapsed.plan, ended_on: p.lapsed.on } } : {}),
      month: p.month,
      ...(p.unlimited
        ? { daily_limits: "none" }
        : {
            free_limit: p.limit,
            used_this_month: p.used,
            left_this_month: p.left,
            buckets: { posts: p.buckets?.post, comment_replies: p.buckets?.reply, messages: p.buckets?.message },
            reads: { used_today: p.reads?.used, limit_per_day: p.reads?.limit, left_today: p.reads?.left },
            restarts_on: p.restartsOn,
            ...(c.auth.client === "openai" ? { plans_page: PLANS_PAGE } : { pay_url: p.payUrl, price: p.price, year_price: p.yearPrice, year_pay_url: p.yearPayUrl }),
          }),
    };
    return out(data, planSentence(p, c.auth.client), false);
  },
};

export const readTools: McpToolDef[] = [list_accounts, list_scheduled_posts, list_comments, list_conversations, get_insights, get_tiktok_boost_brief, list_media, get_plan];
