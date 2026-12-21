// The bot's own profile through the Bot API: name, descriptions, commands,
// menu button, profile photo. Validate first, never cut text, never throw.
import { tgCall, type TgErr, type TgOk, type TgResult } from "./api";
import { tgUpload, type UploadFile } from "./api-upload";

// An error with `unsupported` set means Telegram does not know the method
// (old Bot API): the UI then shows the @BotFather fallback.
export type TgProfileErr = TgErr & { unsupported?: boolean };
export type ProfileResult<T> = TgOk<T> | TgProfileErr;

const local = (description: string): TgErr => ({
  ok: false,
  status: 0,
  code: 0,
  description,
});

// language_code is two-letter ISO 639-1, or "" (the default for everyone).
function badLang(lang: string | undefined): TgErr | null {
  if (lang === undefined || lang === "") return null;
  return /^[a-z]{2}$/.test(lang) ? null : local("bad language: use a two-letter code like en");
}

const langPart = (lang: string | undefined): Record<string, unknown> =>
  lang === undefined ? {} : { language_code: lang };

function tooLong(what: string, max: number): TgErr {
  return local(`too long: ${what} ${max}`);
}

export function isUnsupported(r: TgResult<unknown>): boolean {
  return !r.ok && (r as TgProfileErr).unsupported === true;
}

function markUnsupported<T>(r: TgResult<T>): ProfileResult<T> {
  if (r.ok) return r;
  if (r.status === 404 || r.code === 404) {
    return { ...r, unsupported: true, description: `unsupported: ${r.description}` };
  }
  return r;
}

/* name and descriptions */

export async function setName(token: string, name: string, lang?: string): Promise<TgResult<boolean>> {
  const bad = badLang(lang);
  if (bad) return bad;
  if ([...name].length > 64) return tooLong("name", 64);
  return tgCall<boolean>(token, "setMyName", { name, ...langPart(lang) });
}

export async function setDescription(
  token: string,
  text: string,
  lang?: string,
): Promise<TgResult<boolean>> {
  const bad = badLang(lang);
  if (bad) return bad;
  if ([...text].length > 512) return tooLong("description", 512);
  return tgCall<boolean>(token, "setMyDescription", { description: text, ...langPart(lang) });
}

export async function setShortDescription(
  token: string,
  text: string,
  lang?: string,
): Promise<TgResult<boolean>> {
  const bad = badLang(lang);
  if (bad) return bad;
  if ([...text].length > 120) return tooLong("short description", 120);
  return tgCall<boolean>(token, "setMyShortDescription", {
    short_description: text,
    ...langPart(lang),
  });
}

export async function getName(token: string, lang?: string): Promise<TgResult<string>> {
  const bad = badLang(lang);
  if (bad) return bad;
  const r = await tgCall<{ name?: string }>(token, "getMyName", langPart(lang));
  return r.ok ? { ok: true, result: r.result.name ?? "" } : r;
}

export async function getDescription(token: string, lang?: string): Promise<TgResult<string>> {
  const bad = badLang(lang);
  if (bad) return bad;
  const r = await tgCall<{ description?: string }>(token, "getMyDescription", langPart(lang));
  return r.ok ? { ok: true, result: r.result.description ?? "" } : r;
}

export async function getShortDescription(token: string, lang?: string): Promise<TgResult<string>> {
  const bad = badLang(lang);
  if (bad) return bad;
  const r = await tgCall<{ short_description?: string }>(
    token,
    "getMyShortDescription",
    langPart(lang),
  );
  return r.ok ? { ok: true, result: r.result.short_description ?? "" } : r;
}

/* commands */

export type BotCommand = { command: string; description: string };
export type CommandScope = { type: string; chat_id?: string | number };
type CommandOpts = { lang?: string; scope?: CommandScope };

const COMMAND = /^[a-z0-9_]{1,32}$/;

function scopePart(o: CommandOpts | undefined): Record<string, unknown> {
  return { ...(o?.scope ? { scope: o.scope } : {}), ...langPart(o?.lang) };
}

export async function setCommands(
  token: string,
  commands: BotCommand[],
  opts?: CommandOpts,
): Promise<TgResult<boolean>> {
  const bad = badLang(opts?.lang);
  if (bad) return bad;
  if (commands.length > 100) return local("too many commands: 100 at most");
  const seen = new Set<string>();
  for (const c of commands) {
    if (!COMMAND.test(c.command)) {
      return local("bad command: 1 to 32 characters, lowercase letters, digits and _");
    }
    if (seen.has(c.command)) return local(`command used twice: ${c.command}`);
    seen.add(c.command);
    const len = [...c.description].length;
    if (len < 1 || len > 256) return local("bad command description: 1 to 256 characters");
  }
  return tgCall<boolean>(token, "setMyCommands", { commands, ...scopePart(opts) });
}

export async function getCommands(
  token: string,
  opts?: CommandOpts,
): Promise<TgResult<BotCommand[]>> {
  const bad = badLang(opts?.lang);
  if (bad) return bad;
  const r = await tgCall<BotCommand[]>(token, "getMyCommands", scopePart(opts));
  return r.ok ? { ok: true, result: Array.isArray(r.result) ? r.result : [] } : r;
}

export async function deleteCommands(token: string, opts?: CommandOpts): Promise<TgResult<boolean>> {
  const bad = badLang(opts?.lang);
  if (bad) return bad;
  return tgCall<boolean>(token, "deleteMyCommands", scopePart(opts));
}

/* menu button (default for all private chats: no chat_id) */

export function setMenuButtonCommands(token: string): Promise<TgResult<boolean>> {
  return tgCall<boolean>(token, "setChatMenuButton", { menu_button: { type: "commands" } });
}

export async function setMenuButtonWebApp(
  token: string,
  o: { text: string; url: string },
): Promise<TgResult<boolean>> {
  const len = [...o.text].length;
  if (len < 1 || len > 64) return local("bad button text: 1 to 64 characters");
  if (!/^https:\/\/[^\s]+$/i.test(o.url)) return local("bad link: it must start with https://");
  return tgCall<boolean>(token, "setChatMenuButton", {
    menu_button: { type: "web_app", text: o.text, web_app: { url: o.url } },
  });
}

export function getMenuButton(
  token: string,
): Promise<TgResult<{ type: string; text?: string; web_app?: { url: string } }>> {
  return tgCall(token, "getChatMenuButton");
}

/* profile photo (Bot API 10.5) */

export async function setProfilePhoto(
  token: string,
  file: Omit<UploadFile, "field">,
): Promise<ProfileResult<boolean>> {
  if (!/^image\/(jpeg|jpg|png)(;|$)/i.test(file.mime)) {
    return local("bad picture: use a JPG or PNG");
  }
  const r = await tgUpload<boolean>(
    token,
    "setMyProfilePhoto",
    { photo: JSON.stringify({ type: "static", photo: "attach://photo_file" }) },
    { ...file, field: "photo_file" },
  );
  return markUnsupported(r);
}

export async function removeProfilePhoto(token: string): Promise<ProfileResult<boolean>> {
  return markUnsupported(await tgCall<boolean>(token, "removeMyProfilePhoto"));
}
