// Web Push is optional: with VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY unset nothing is sent and the "Notify me" toggle is hidden.
// The private key stays on the server: only `publicKey` ever goes to the browser.

export interface PushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

const clean = (v: string | undefined): string => (v ?? "").trim();

/** The VAPID settings, or null when push is off. VAPID_SUBJECT is a mailto: or https: contact (defaults to the site). */
export function pushConfig(env: Record<string, string | undefined> = process.env): PushConfig | null {
  const publicKey = clean(env.VAPID_PUBLIC_KEY);
  const privateKey = clean(env.VAPID_PRIVATE_KEY);
  if (!publicKey || !privateKey) return null;
  const subject = clean(env.VAPID_SUBJECT);
  return { publicKey, privateKey, subject: /^(mailto:|https:\/\/)/.test(subject) ? subject : "https://gituas.com" };
}

export const pushEnabled = (env: Record<string, string | undefined> = process.env): boolean => pushConfig(env) !== null;

/** What the browser may know: whether push is on, and the public key it needs to subscribe. */
export function publicPushInfo(env: Record<string, string | undefined> = process.env): { enabled: boolean; publicKey: string } {
  const cfg = pushConfig(env);
  return cfg ? { enabled: true, publicKey: cfg.publicKey } : { enabled: false, publicKey: "" };
}
