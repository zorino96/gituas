// WhatsApp ice breakers and slash commands (G-28): the prompts a new customer sees as tap-to-send buttons, and the "/" commands
// they can pick from the list. Set on the business phone number with conversational_automation. Tapping one sends its text as an
// ordinary customer message, so the inbound parser needs no change.
// Docs: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/conversational-components
// Limits from the doc: up to 4 ice breakers of at most 80 characters, up to 30 commands; a command name is at most 32 characters
// and its hint at most 256; no emoji. The command name format (lower-case letters, digits, underscores) is our own stricter rule: verify live.

export const ICE_BREAKER_MAX = 4;
export const ICE_BREAKER_CHARS = 80;
export const COMMAND_MAX = 30;
export const COMMAND_NAME_CHARS = 32;
export const COMMAND_HINT_CHARS = 256;

/** Pictographs and the joiners that glue them together. */
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Presentation}‍️]/u;
const COMMAND_NAME = /^[a-z0-9_]+$/;

export interface IceBreakerCommand {
  /** The text after the slash, without the slash: "price" for "/price". */
  name: string;
  /** What the customer reads in the command list. */
  hint: string;
}

/** The app's own shape: what the shop saved (and what it shows when it is read back). */
export interface IceBreakers {
  prompts: string[];
  commands: IceBreakerCommand[];
}

export type IceBreakerProblem =
  | "too_many_prompts"
  | "prompt_too_long"
  | "emoji"
  | "bad_command_name"
  | "duplicate_command"
  | "command_hint_empty"
  | "command_hint_too_long"
  | "too_many_commands";

/** Length in characters as WhatsApp counts them (code points, so one Kurdish or Arabic letter is one). */
const chars = (s: string): number => Array.from(s).length;

/**
 * Clean what the shop typed. Blank rows are dropped; anything WhatsApp would refuse is reported with its reason instead of being
 * cut, so the shop sees what to fix. Command names are lower-cased and a leading slash is removed.
 */
export function cleanIceBreakers(input: { prompts?: unknown; commands?: unknown }): { ok: true; value: IceBreakers } | { ok: false; reason: IceBreakerProblem } {
  const rawPrompts = Array.isArray(input.prompts) ? input.prompts : [];
  const prompts = rawPrompts.map((p) => (typeof p === "string" ? p.trim() : "")).filter(Boolean);
  if (prompts.length > ICE_BREAKER_MAX) return { ok: false, reason: "too_many_prompts" };
  for (const p of prompts) {
    if (chars(p) > ICE_BREAKER_CHARS) return { ok: false, reason: "prompt_too_long" };
    if (EMOJI.test(p)) return { ok: false, reason: "emoji" };
  }

  const rawCommands = Array.isArray(input.commands) ? input.commands : [];
  const commands: IceBreakerCommand[] = [];
  const names = new Set<string>();
  for (const c of rawCommands) {
    const row = c && typeof c === "object" ? (c as { name?: unknown; hint?: unknown }) : {};
    const name = (typeof row.name === "string" ? row.name : "").trim().replace(/^\/+/, "").toLowerCase();
    const hint = typeof row.hint === "string" ? row.hint.trim() : "";
    // A row with neither a name nor a hint is an empty line in the form, not a command.
    if (!name && !hint) continue;
    if (!name || chars(name) > COMMAND_NAME_CHARS || !COMMAND_NAME.test(name)) return { ok: false, reason: "bad_command_name" };
    if (names.has(name)) return { ok: false, reason: "duplicate_command" };
    if (!hint) return { ok: false, reason: "command_hint_empty" };
    if (chars(hint) > COMMAND_HINT_CHARS) return { ok: false, reason: "command_hint_too_long" };
    if (EMOJI.test(hint)) return { ok: false, reason: "emoji" };
    names.add(name);
    commands.push({ name, hint });
  }
  if (commands.length > COMMAND_MAX) return { ok: false, reason: "too_many_commands" };

  return { ok: true, value: { prompts, commands } };
}

/** The request body for conversational_automation (the doc's sample shape). An empty list clears that part. */
export function iceBreakersBody(v: IceBreakers): { prompts: string[]; commands: { command_name: string; command_description: string }[] } {
  return {
    prompts: v.prompts,
    commands: v.commands.map((c) => ({ command_name: c.name, command_description: c.hint })),
  };
}

/** Read the conversational_automation object Meta returns (GET ?fields=conversational_automation). Unknown or missing parts become empty lists. */
export function readIceBreakers(raw: unknown): IceBreakers {
  const o = raw && typeof raw === "object" ? (raw as { prompts?: unknown; commands?: unknown }) : {};
  const prompts = Array.isArray(o.prompts) ? o.prompts.filter((p): p is string => typeof p === "string" && p.trim() !== "") : [];
  const commands: IceBreakerCommand[] = [];
  for (const c of Array.isArray(o.commands) ? o.commands : []) {
    const row = c && typeof c === "object" ? (c as { command_name?: unknown; command_description?: unknown }) : {};
    if (typeof row.command_name !== "string" || !row.command_name) continue;
    commands.push({ name: row.command_name, hint: typeof row.command_description === "string" ? row.command_description : "" });
  }
  return { prompts, commands };
}
