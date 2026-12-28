// The "connect your page first" step of a new owner's first screen. Pure: which accounts are connected decides what is shown,
// and the screens (the chat, the classic Today page) only draw the answer.

/** Which accounts the workspace has connected. Only what is known; a missing key counts as not connected. */
export interface FirstScreenConnections {
  facebook: boolean;
  instagram: boolean;
  tiktok?: boolean;
  youtube?: boolean;
  whatsapp?: boolean;
  /** A Telegram bot is connected (only ever set while Telegram is on for the workspace). */
  telegram?: boolean;
  /** Telegram is on for the workspace (a key only then): the step may offer it when nothing is connected. */
  telegramOn?: boolean;
  /** The shop has no store yet and the setup interview is on: the first Facebook or Instagram connection goes on to the interview. */
  setupFirst?: boolean;
  tiktokSoon?: boolean;
  /** A shop opened outside Iraq (a key only then): the step numbers itself, says what each platform asks for and offers e-mail help. */
  outside?: boolean;
}

/**
 * "none": nothing at all is connected (the full "Connect your page first" step).
 * "meta": only TikTok and/or YouTube are connected. They can post, but comments, messages, replies and orders come only from
 *         Facebook, Instagram and WhatsApp, so a short step says so.
 * null:   a Facebook Page, an Instagram account or a WhatsApp number is connected: nothing is shown.
 */
export type ConnectFirstMode = "none" | "meta" | null;

export function connectFirstMode(c: FirstScreenConnections | null | undefined): ConnectFirstMode {
  if (!c) return null;
  if (c.facebook || c.instagram || c.whatsapp || c.telegram) return null;
  return c.tiktok || c.youtube ? "meta" : "none";
}

/** The buttons of the step, in order: [platform key, ...]. "WA" is a plain link to the WhatsApp page (it has its own sign-up). */
export type FirstButton = "FB" | "IG" | "TT" | "WA" | "YT" | "TG";

// Instagram first: it needs no Facebook Page, and more of the people who start it finish it.
export function connectFirstButtons(mode: Exclude<ConnectFirstMode, null>, c: FirstScreenConnections): { main: FirstButton[]; more: FirstButton[] } {
  if (mode === "meta") return { main: ["IG", "FB", "WA"], more: [] };
  // Telegram goes last, and only for a workspace it is on for: any other gets exactly the old buttons.
  if (c.telegramOn) return { main: ["IG", "FB", ...(c.tiktok ? [] : (["TT"] as FirstButton[])), "WA"], more: [...(c.youtube ? [] : (["YT"] as FirstButton[])), "TG"] };
  return { main: ["IG", "FB", ...(c.tiktok ? [] : (["TT"] as FirstButton[])), "WA"], more: c.youtube ? [] : ["YT"] };
}

/**
 * Whether the data show_accounts gave the model says nothing at all is connected: no Facebook Page, Instagram account, TikTok account
 * or YouTube channel, and a WhatsApp number that is known not to be connected. An unreadable WhatsApp state is not "nothing connected".
 */
export function nothingConnectedIn(data: unknown): boolean {
  const d = accountsIn(data);
  if (!d) return false;
  const lists = Object.values(d.platforms);
  if (lists.length === 0 || lists.some((l) => !Array.isArray(l) || l.length > 0)) return false;
  return d.whatsapp?.connected === false;
}

/** The same data says that no Facebook Page and no Instagram account is connected: no comment can be read, whatever else is connected. */
export function noCommentSourceIn(data: unknown): boolean {
  const p = accountsIn(data)?.platforms;
  return !!p && [p.facebook, p.instagram].every((l) => Array.isArray(l) && l.length === 0);
}

/** The same data says that only TikTok and/or YouTube are connected (mode "meta"). An unreadable WhatsApp state is not "not connected". */
export function onlyVideoConnectedIn(data: unknown): boolean {
  const d = accountsIn(data);
  return !!d && noCommentSourceIn(data) && d.whatsapp?.connected === false && [d.platforms.tiktok, d.platforms.youtube].some((l) => Array.isArray(l) && l.length > 0);
}

function accountsIn(data: unknown): { platforms: Record<string, unknown>; whatsapp?: { connected?: boolean } } | null {
  const d = data as { platforms?: unknown } | null | undefined;
  return d && typeof d === "object" && d.platforms && typeof d.platforms === "object" ? (d as { platforms: Record<string, unknown> }) : null;
}
