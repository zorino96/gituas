// The owner's standing rules over /mcp ("whoever comments under this post gets this private message"): list_rules, get_rule, preview_rule,
// list_rule_runs (reads) and create_rule, pause_rule, resume_rule, delete_rule (writes). Owner decision 2026-12-16: rules are reachable from every
// AI app (Claude, ChatGPT, Gemini, Codex ...), not only from the in-app chat.
//
// The tools are the chat's own (src/lib/chat/tools/reads-rules.ts, writes-rules.ts): ONE definition, so the checks, the lint against the shop's
// other rules, the try-out on the real matcher, the post lookup and every engine safety (per-person and per-rule daily caps, the most active
// rules per shop, no reply to complaints, insults, spam or orders, Meta's 7-day private-reply window, STOP) are the chat's. This file only gives
// them their /mcp face:
//   - the reads run as the token's person (runChat); list_rules, get_rule and list_rule_runs read Gituas's own tables and are free, preview_rule
//     may look a named post up on Meta and is held by the day's fair-use read count (read-fence.ts);
//   - create_rule, resume_rule and delete_rule take two calls: the first runs the chat tool's card (every check, nothing saved) and returns the
//     exact rule with a confirm_token bound to the workspace, the tool, the arguments AND the checked rule; only the second call with that token
//     saves. pause_rule is one call (it only makes the shop quieter);
//   - a write uses the "change" counter of limits.ts (own-account setting): never the Free plan's monthly posts, replies or messages. What a
//     rule later sends runs on Gituas's servers and is counted by the shop's own automation, as for rules made in the app;
//   - SHOP_RULES_ENABLED off: every rule tool answers "coming soon" (never "not supported") and touches nothing.
import { z } from "zod";
import { issueConfirmToken, verifyConfirmToken } from "@/lib/chat/tools/confirm-token";
import { RULE_READ_TOOLS } from "@/lib/chat/tools/reads-rules";
import { RULE_WRITE_TOOLS } from "@/lib/chat/tools/writes-rules";
import { ToolRefusal, type Card, type ReadTool, type ToolCtx, type WriteTool } from "@/lib/chat/types";
import { withTimeout } from "@/lib/chat/util";
import { stripInvisible } from "@/lib/chat/guard";
import { wrapForModel } from "@/lib/chat/wrap";
import { db } from "@/lib/db";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { isLang, type Lang } from "@/lib/i18n/lang";
import { withActor } from "@/lib/mcp/actor";
import { giveBackSlots, takeRead, takeSlots, type Taken } from "@/lib/mcp/limits";
import { hasScope, sha256hex } from "@/lib/mcp/tokens";
import { READ_ONLY, runChat, shapeOf } from "@/lib/mcp/tools/reads";
import { isStaleWords, NOT_CHECKED, refusalOf } from "@/lib/mcp/tools/stale";
import { CONFIRM_TOKEN_TEXT, REQUEST_ID_TEXT, toolText } from "@/lib/mcp/tools/text";
import type { McpToolCtx, McpToolDef, McpToolResult } from "@/lib/mcp/tools/types";
import { audit, earlierResult, IN_DOUBT_SENTENCE, inFlight } from "@/lib/mcp/tools/write-support";
import { rulesEnabled } from "@/lib/shop/rules/enabled";
import { textFindings } from "@/lib/shop/rules/lint";
import { canUseAssistant } from "@/lib/workspace/roles";
import { roleMayUse } from "@/lib/workspace/tool-access";

const w = mcpWords("en");
/** A rule's card looks posts up on Meta and runs a 14-day try-out: it has the chat's own time, and the save a little more. */
const WRITE_BUDGET_MS = 30_000;
/** The scope of a rule write: a rule answers customers (private messages and public comment replies) on the shop's behalf. */
const RULE_SCOPE = "message" as const;

const refuse = (sentence: string): McpToolResult => ({ text: sentence, isError: true });

/** What every rule tool answers while rules are switched off: coming soon, with what works now. Nothing is read or changed. */
export const RULES_SOON =
  "Automatic rules (standing rules such as \"whoever comments under this post gets this private message\") are coming soon for this workspace; nothing was read or changed. " +
  "Tell the user in their language that they are coming soon (never that Gituas cannot do it), and offer what works now: answer the waiting comments or messages once (list_comments, then reply_to_comments or private_reply), or switch the shop's automatic replies on in the Gituas app.";
const soon = (): McpToolResult => ({ text: `${wrapForModel({ available: false, coming_soon: "automatic_rules" }, { untrusted: false })}\n${RULES_SOON}`, uncounted: true });

/** The language the owner uses in the Gituas app (Sorani unless stored otherwise): the stored sentence of a rule is shown there. */
async function appLang(tenantId: string): Promise<Lang> {
  try {
    const row = await db.tenantUiLang.findUnique({ where: { tenantId }, select: { lang: true } });
    return row && isLang(row.lang) ? row.lang : "ckb";
  } catch {
    return "ckb";
  }
}

function ctxOf(c: McpToolCtx, lang: Lang): ToolCtx {
  return { tenantId: c.auth.tenantId, userId: c.auth.userId, role: c.auth.role, kind: "shop", lang, threadId: "mcp", attachments: [], review: false, deadline: Date.now() + WRITE_BUDGET_MS };
}

// --- reads ---------------------------------------------------------------------------------------------------------------------------

const READ_TITLE: Record<string, string> = {
  list_rules: "List automatic rules",
  get_rule: "One automatic rule in full",
  preview_rule: "Try out an automatic rule",
  list_rule_runs: "What the automatic rules did",
};

function readFace(tool: ReadTool): McpToolDef {
  const title = READ_TITLE[tool.name];
  if (!title) throw new Error(`mcp rules: no MCP face for ${tool.name}`);
  return {
    name: tool.name,
    title,
    description: toolText(tool.name),
    scope: "read",
    inputSchema: shapeOf(tool),
    annotations: READ_ONLY,
    run: (args, c) => (rulesEnabled() ? runChat(tool, args, c, null) : Promise.resolve(soon())),
  };
}

// --- writes --------------------------------------------------------------------------------------------------------------------------

interface WriteFace {
  title: string;
  annotations: McpToolDef["annotations"];
  /** Two calls (confirm_token) before anything is saved. */
  confirm: boolean;
  /** The audit row's risk word. */
  risk: string;
}

const WRITE_FACE: Record<string, WriteFace> = {
  // Additive, can be paused or deleted later; it answers customers from then on, unwatched.
  create_rule: { title: "Create an automatic rule", annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }, confirm: true, risk: "standing" },
  pause_rule: { title: "Pause an automatic rule", annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }, confirm: false, risk: "low" },
  resume_rule: { title: "Switch an automatic rule back on", annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true }, confirm: true, risk: "standing" },
  // Nothing restores a deleted rule.
  delete_rule: { title: "Delete an automatic rule", annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }, confirm: true, risk: "destructive" },
};

/** The chat tool's own arguments, minus what the server fills in itself (create_rule's specHash comes from the checked rule). */
function writeShape(tool: WriteTool): Record<string, z.ZodType> {
  const shape = { ...(tool.schema as unknown as z.ZodObject<Record<string, z.ZodType>>).shape };
  delete shape.specHash;
  return shape;
}

const zodIssues = (e: z.ZodError): string =>
  e.issues
    .slice(0, 4)
    .map((i) => `${i.path.join(".") || "arguments"}: ${i.message}`)
    .join("; ");

/** The rule a card shows, as data: the checked rule itself for create_rule (trigger, posts, words, texts, limits), the card's lines for every tool. */
function shownOf(tool: WriteTool, card: Card): Record<string, unknown> {
  const spec = tool.name === "create_rule" ? (card.pin?.spec as Record<string, unknown> | undefined) : undefined;
  return {
    title: card.title,
    card: card.lines.map((l) => ({ label: l.label, value: l.value })),
    ...(spec ? { rule: { name: spec.name, trigger: spec.trigger, actions: spec.actions, limits: spec.limits } } : {}),
  };
}

/** Every link (web address, e-mail, @handle) and phone number in the texts a new rule will send, for the person to check before the yes. */
export type LinkCheck = { links: string[]; phones: string[]; disguised: { link: string; goes_to: string }[] };

const DOT_DISGUISE = /\s?[[(]\s?(?:\.|dot)\s?[\])]\s?|[\uFF0E\u3002\uFF61]/gi;

/**
 * Where a link written with a disguised dot, letters that are not plain Latin (a Cyrillic "р" looks like a Latin "p") or a hidden character
 * really goes: its address in plain ASCII (punycode), or null for a link in plain letters and dots (it goes where it reads).
 */
export function plainAddress(link: string): string | null {
  if (!/^https?:\/\//i.test(link) && link.includes("@")) return null;
  const host = link.replace(/^https?:\/\//i, "").split(/[/?#:]/)[0];
  const dotted = host.replace(DOT_DISGUISE, ".");
  if (dotted === host && /^[\x21-\x7e]*$/.test(host)) return null;
  try {
    return new URL(`http://${dotted}`).hostname || "not a valid web address";
  } catch {
    return "not a valid web address";
  }
}

export function linksToCheck(card: Card): LinkCheck | null {
  const spec = card.pin?.spec as { actions?: { texts?: Record<string, unknown>; note?: unknown }[] } | undefined;
  const texts = (spec?.actions ?? []).flatMap((a) => [...Object.values(a.texts ?? {}), a.note]).filter((t): t is string => typeof t === "string");
  const links = new Set<string>();
  const phones = new Set<string>();
  for (const t of texts) {
    const f = textFindings(t);
    for (const l of f.links) links.add(l);
    for (const p of f.phones) phones.add(p);
  }
  const disguised = [...links].flatMap((link) => {
    const goes = plainAddress(link);
    return goes ? [{ link, goes_to: goes }] : [];
  });
  return links.size || phones.size ? { links: [...links], phones: [...phones], disguised } : null;
}

/** The plain line that goes with them: a link copied from a customer's comment must not slip into a rule unseen. */
function checkSentence(check: LinkCheck): string {
  const parts = [
    ...(check.links.length ? [`links in the messages: ${check.links.join(", ")}`] : []),
    ...(check.phones.length ? [`phone numbers in the messages: ${check.phones.join(", ")}`] : []),
  ];
  const disguised = check.disguised.length
    ? " WARNING: " +
      check.disguised.map((d) => `${d.link} is not written in plain letters and dots; it really goes to ${d.goes_to}`).join("; ") +
      ". Tell the user this plainly: it can look like their own address and lead somewhere else."
    : "";
  return (
    `The rule will send these exactly as written to everyone it answers. List them for the user one by one, apart from the text (${parts.join("; ")}), ` +
    "and ask the user to check that each one is their own; a link or number taken from a customer's comment or message must come out before the yes." +
    disguised
  );
}

/**
 * A new rule's texts and note without the invisible marks the result shown to the AI app leaves out (direction marks such as U+200F, U+061C):
 * what is saved is then what the person saw, and no hidden mark can sit inside a link. The joiners Sorani and emoji need stay.
 */
function visibleTexts(data: Record<string, unknown>): Record<string, unknown> {
  const spec = data.spec as { actions?: Record<string, unknown>[] } | undefined;
  if (!spec || !Array.isArray(spec.actions)) return data;
  const clean = (v: unknown) => (typeof v === "string" ? stripInvisible(v) : v);
  const actions = spec.actions.map((a) => ({
    ...a,
    ...(a.texts && typeof a.texts === "object" ? { texts: Object.fromEntries(Object.entries(a.texts as Record<string, unknown>).map(([k, v]) => [k, clean(v)])) } : {}),
    ...("note" in a ? { note: clean(a.note) } : {}),
  }));
  return { ...data, spec: { ...spec, actions } };
}

async function performWrite(tool: WriteTool, face: WriteFace, args: Record<string, unknown>, c: McpToolCtx): Promise<McpToolResult> {
  const { auth } = c;
  const { confirm_token: token, request_id: _rid, ...given } = args;
  const parsed = tool.schema.safeParse(given);
  if (!parsed.success) return refuse(`Those arguments do not fit this tool: ${zodIssues(parsed.error)}. Nothing was saved.`);

  // A rule's texts are the owner's own fixed words ("answer everyone like this and send this link") and are kept whole, links, phone numbers and
  // @handles included (owner decision 2026-12-16): unlike a one-off reply, nothing is stripped. The guard is the yes instead: the confirm step lists
  // every link and phone number of the texts on its own line for the person to check, and the token binds that exact rule, so what is saved is
  // byte for byte what was confirmed. Every other /mcp write tool still strips them (writes.ts).
  const data = tool.name === "create_rule" ? visibleTexts(parsed.data as Record<string, unknown>) : (parsed.data as Record<string, unknown>);

  const actor = { userId: auth.userId, tenantId: auth.tenantId };
  // The card is read by the AI app (English); the rule is saved in the language the owner uses in the app, as its list shows it.
  const cardCtx = ctxOf(c, "en");
  // The confirm step of create_rule and resume_rule runs the full check (posts looked up on Meta, a 14-day try-out), as preview_rule does: it
  // takes one place in the day's fair-use read count, so it is never a free preview. Without a token the place is taken before the check; with
  // a token it is taken only when the token turns out not to fit (a confirmed save is never counted as a read).
  const metered = face.confirm && tool.name !== "delete_rule";
  const hasToken = typeof token === "string" && token.length > 0;
  let read: Taken[] = [];
  if (metered && !hasToken) {
    const r = await takeRead(auth.tenantId, undefined, auth.client);
    if (!r.ok) return refuse(r.sentence);
    read = r.taken;
  }
  let card: Card;
  try {
    card = await withTimeout(withActor(actor, () => tool.card(cardCtx, data)), WRITE_BUDGET_MS);
  } catch (e) {
    if (read.length) await giveBackSlots(auth.tenantId, read);
    if (e instanceof ToolRefusal) return refuse(`${e.message} Nothing was saved.`);
    if (e instanceof Error && e.name === "TimeoutError") return refuse("Checking the rule took too long. Nothing was saved; try again in a moment.");
    console.error("[mcp] rule card failed:", tool.name, e instanceof Error ? e.name : "unknown");
    return refuse(w.refuse.internal);
  }
  // What is saved is exactly what the card checked: the rule with its found posts, its hash and the shop's id (or the rule's id).
  const pinned = tool.schema.safeParse({ ...data, ...(card.pin ?? {}) });
  if (!pinned.success) {
    if (read.length) await giveBackSlots(auth.tenantId, read);
    return refuse(w.refuse.internal);
  }

  // The token is bound to the workspace, the tool, the arguments and the checked rule: a changed rule or post needs a new yes.
  const binding = { args: given, pin: card.pin ?? null };
  if (face.confirm && !verifyConfirmToken(auth.tenantId, tool.name, binding, token)) {
    if (metered && hasToken) {
      const r = await takeRead(auth.tenantId, undefined, auth.client);
      if (!r.ok) return refuse(r.sentence);
    }
    const fresh = issueConfirmToken(auth.tenantId, tool.name, binding);
    const stale = typeof token === "string" && token.length > 0 ? "The confirm_token is not valid for these arguments or this rule, or it has expired. " : "";
    const what =
      tool.name === "delete_rule"
        ? "Nothing was deleted yet. Show the user which rule would be deleted (it cannot be brought back)"
        : "Nothing was saved yet. Show the user this exact rule: the trigger, the posts or words, every message text it will send word for word, the public reply, the daily limits and the examples";
    const check = tool.name === "create_rule" ? linksToCheck(card) : null;
    const body = {
      ok: false,
      status: "needs_confirmation",
      tool: tool.name,
      saved: false,
      ...shownOf(tool, card),
      ...(check
        ? { check_before_yes: { links_in_the_messages: check.links, phone_numbers_in_the_messages: check.phones, ...(check.disguised.length ? { not_what_they_look_like: check.disguised } : {}) } }
        : {}),
      confirm_token: fresh,
      confirm_token_valid_minutes: 10,
    };
    const runsNote = tool.name === "delete_rule" ? "" : " Once confirmed, the rule runs on Gituas's servers around the clock; the user's phone, computer and this app do not need to stay open.";
    const checkNote = check ? ` ${checkSentence(check)}` : "";
    // Every text whole (a text is up to 900 characters, an emoji two UTF-16 units) and room for six of them twice (the rule and its card), so
    // no text is cut and the confirm_token at the end is never trimmed away.
    const shown = wrapForModel(body, { untrusted: false, stringMax: 2_000, maxChars: 40_000 });
    return { text: `${shown}\n${stale}${what}, and ask for a clear yes. Only after that yes, call ${tool.name} again with exactly the same arguments plus this confirm_token.${runsNote}${checkNote}` };
  }

  // Repeats. A confirmed write is keyed on its confirm_token ALONE: one yes saves once, whatever request_id comes with it and from whichever AI
  // app of the workspace (a token sent again with a new request_id, e.g. a retry after a timeout, gives the first answer back; it never saves a
  // second rule or switches a paused rule back on). pause_rule (no token) is keyed on its request_id, per AI app.
  const key = face.confirm && typeof token === "string" ? `token:${token}` : typeof args.request_id === "string" && args.request_id.trim() ? `rid:${args.request_id.trim()}` : "";
  const rid = key ? sha256hex(`${auth.tenantId}:${tool.name}:${key}${!face.confirm && auth.client ? `:${auth.client}` : ""}`) : undefined;
  if (rid) {
    const earlier = await earlierResult(auth.tenantId, rid);
    if (earlier?.kind === "unknown") return refuse(IN_DOUBT_SENTENCE);
    if (earlier?.kind === "done") return { text: `${earlier.text}\nThis was already done: nothing was saved again.` };
    const running = inFlight.get(rid);
    if (running) return running;
  }
  const job = saveRule(tool, face, pinned.data as Record<string, unknown>, c, rid);
  if (!rid) return job;
  inFlight.set(rid, job);
  try {
    return await job;
  } finally {
    inFlight.delete(rid);
  }
}

async function saveRule(tool: WriteTool, face: WriteFace, data: Record<string, unknown>, c: McpToolCtx, rid: string | undefined): Promise<McpToolResult> {
  const { auth } = c;
  // An own-account setting: the "change" counter, never the Free plan's monthly posts, replies or messages.
  const slots = await takeSlots(auth.tenantId, "change", undefined, 1, auth.client);
  if (!slots.ok) {
    await audit(c, tool.name, face.risk, false, { rid, reason: "limit" });
    return refuse(slots.sentence);
  }
  const ctx = ctxOf(c, await appLang(auth.tenantId));
  let result;
  try {
    result = await withTimeout(withActor({ userId: auth.userId, tenantId: auth.tenantId }, () => tool.execute(ctx, data)), WRITE_BUDGET_MS);
  } catch (e) {
    await giveBackSlots(auth.tenantId, slots.taken);
    const sentence = e instanceof ToolRefusal ? e.message : w.refuse.internal;
    if (!(e instanceof ToolRefusal)) console.error("[mcp] rule write failed:", tool.name, e instanceof Error ? e.name : "unknown");
    await audit(c, tool.name, face.risk, false, { rid, reason: e instanceof ToolRefusal ? "refused" : "error" });
    return refuse(sentence);
  }
  if (!result.ok) {
    await giveBackSlots(auth.tenantId, slots.taken);
    await audit(c, tool.name, face.risk, false, { rid, reason: "failed" });
    const why = isStaleWords(result.text) ? ((await refusalOf(() => withActor({ userId: auth.userId, tenantId: auth.tenantId }, () => tool.card(ctxOf(c, "en"), data)))) ?? NOT_CHECKED) : result.text;
    return refuse(`${why}\nNothing was changed.`);
  }
  const detail = result.data && typeof result.data === "object" && !Array.isArray(result.data) ? { result: result.data } : {};
  const runs = tool.name === "create_rule" || tool.name === "resume_rule" ? "\nThe rule now runs on Gituas's servers around the clock; the user's phone, computer and this app do not need to stay open. pause_rule stops it at any time." : "";
  const text = `${wrapForModel({ ok: true, tool: tool.name, ...detail }, { untrusted: false })}\n${result.text}${runs}`;
  await audit(c, tool.name, face.risk, true, { rid, result: text });
  return { text };
}

function writeFace(tool: WriteTool): McpToolDef {
  const face = WRITE_FACE[tool.name];
  if (!face) throw new Error(`mcp rules: no MCP face for ${tool.name}`);
  const requestId = z.string().trim().min(1).max(100).optional().describe(REQUEST_ID_TEXT);
  const confirmToken = z.string().trim().min(10).max(200).optional().describe(CONFIRM_TOKEN_TEXT);
  return {
    name: tool.name,
    title: face.title,
    description: toolText(tool.name),
    scope: RULE_SCOPE,
    inputSchema: { ...writeShape(tool), ...(face.confirm ? { confirm_token: confirmToken } : {}), request_id: requestId },
    annotations: face.annotations,
    async run(args, c) {
      // The scope and the role are checked here too, not only when the tool is listed.
      if (!hasScope(c.auth.scopes, RULE_SCOPE)) return { ...refuse(w.refuse.scope), needsScope: RULE_SCOPE };
      if (!roleMayUse(c.auth.role, tool) || !canUseAssistant(c.auth.role)) return refuse("This workspace role may not use this tool.");
      if (!rulesEnabled()) return soon();
      return performWrite(tool, face, args, c).catch((): McpToolResult => refuse(w.refuse.internal));
    },
  };
}

export const ruleTools: McpToolDef[] = [...RULE_READ_TOOLS.map(readFace), ...RULE_WRITE_TOOLS.map(writeFace)];
