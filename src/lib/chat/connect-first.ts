// The "connect your page first" step of a new owner's first screen. Pure: which accounts are connected decides what is shown,
// and the screens (the chat, the classic Today page) only draw the answer.

/** Which accounts the workspace has connected. Only what is known; a missing key counts as not connected. */
export interface FirstScreenConnections {
  facebook: boolean;
  instagram: boolean;
  tiktok?: boolean;
  youtube?: boolean;
  whatsapp?: boolean;
  /** The shop has no store yet and the setup interview is on: the first Facebook or Instagram connection goes on to the interview. */
  setupFirst?: boolean;
  tiktokSoon?: boolean;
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
  if (c.facebook || c.instagram || c.whatsapp) return null;
  return c.tiktok || c.youtube ? "meta" : "none";
}

/** The buttons of the step, in order: [platform key, ...]. "WA" is a plain link to the WhatsApp page (it has its own sign-up). */
export type FirstButton = "FB" | "IG" | "TT" | "WA" | "YT";

export function connectFirstButtons(mode: Exclude<ConnectFirstMode, null>, c: FirstScreenConnections): { main: FirstButton[]; more: FirstButton[] } {
  if (mode === "meta") return { main: ["FB", "IG", "WA"], more: [] };
  return { main: ["FB", "IG", ...(c.tiktok ? [] : (["TT"] as FirstButton[])), "WA"], more: c.youtube ? [] : ["YT"] };
}

/**
 * Whether the data show_accounts gave the model says nothing at all is connected: no Facebook Page, Instagram account, TikTok account
 * or YouTube channel, and a WhatsApp number that is known not to be connected. An unreadable WhatsApp state is not "nothing connected".
 */
export function nothingConnectedIn(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const d = data as { platforms?: Record<string, unknown>; whatsapp?: { connected?: boolean } };
  if (!d.platforms || typeof d.platforms !== "object") return false;
  const lists = Object.values(d.platforms);
  if (lists.length === 0 || lists.some((l) => !Array.isArray(l) || l.length > 0)) return false;
  return d.whatsapp?.connected === false;
}
