// The pure logic behind the Team card, the invite page and the menu for staff, kept out of the components so it can be tested without a
// browser: which words an error code gets, how "last active" reads, how a link is shared, which pages a role is shown.
import { can, type Permission, type Role } from "./roles";

/** The card's three role names (the stored role MEMBER is the staff role). */
export type RoleKey = "owner" | "admin" | "staff";
export const roleKey = (role: Role): RoleKey => (role === "OWNER" ? "owner" : role === "ADMIN" ? "admin" : "staff");

/** The roles an invite or a role change may offer, in the order the form lists them (staff first: the common case). */
export const ASSIGNABLE: readonly ("MEMBER" | "ADMIN")[] = ["MEMBER", "ADMIN"];

export type Activity = { kind: "never" } | { kind: "now" } | { kind: "minutes" | "hours" | "days"; n: number };

/** How long ago someone was last active. Under 2 minutes is "now"; the field is empty until they first open the workspace. */
export function activityOf(iso: string | null | undefined, now: number): Activity {
  if (!iso) return { kind: "never" };
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return { kind: "never" };
  const min = Math.floor(Math.max(0, now - at) / 60000);
  if (min < 2) return { kind: "now" };
  if (min < 60) return { kind: "minutes", n: min };
  const hours = Math.floor(min / 60);
  if (hours < 24) return { kind: "hours", n: hours };
  return { kind: "days", n: Math.floor(hours / 24) };
}

/** Whole days an invite is still good for (at least 1 while it has not ended; 0 once it has). */
export function daysLeft(expiresIso: string, now: number): number {
  const ms = Date.parse(expiresIso) - now;
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.max(1, Math.ceil(ms / 86400000));
}

/** "ab***@gmail.com": enough for the invited person to recognise the address, not enough to read it off a forwarded link. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  const name = email.slice(0, at);
  return `${name.slice(0, Math.min(2, name.length))}***${email.slice(at)}`;
}

/** The WhatsApp share address for an invite: the text and the link, opened by the person (nothing is sent from here). */
export function whatsappShareUrl(text: string, link: string): string {
  return `https://wa.me/?text=${encodeURIComponent(`${text}\n${link}`)}`;
}

/** An error code from the server actions, as a key of the words' `errors` (anything unknown reads as the generic one). */
export const TEAM_ERROR_KEYS = ["forbidden", "bad_email", "bad_role", "already_member", "too_many", "not_found", "self", "owner", "last_owner", "rate", "signin"] as const;
export type TeamErrorKey = (typeof TEAM_ERROR_KEYS)[number] | "generic";
export function errorKey(code: unknown): TeamErrorKey {
  return typeof code === "string" && (TEAM_ERROR_KEYS as readonly string[]).includes(code) ? (code as TeamErrorKey) : "generic";
}

/** The shop pages that need a permission staff do not have; the menu hides them for those roles (the page still refuses on its own). */
const SECTION_PERMISSION: ReadonlyArray<readonly [string, Permission]> = [
  ["/app/automation", "configure"],
  ["/app/products", "configure"],
  ["/app/autopilot", "configure"],
];
export function sectionAllowed(role: Role | null, href: string): boolean {
  if (!role) return true;
  const rule = SECTION_PERMISSION.find(([h]) => href === h || href.startsWith(`${h}/`));
  return !rule || can(role, rule[1]);
}

/** Which screen the invite page shows. The page decides from facts it already has; nothing here reads a token. */
export type JoinScreen = "problem" | "signin" | "accept";
export function joinScreen(i: { problem: boolean; signedIn: boolean }): JoinScreen {
  return i.problem ? "problem" : i.signedIn ? "accept" : "signin";
}

/** The reasons the accept page can word: the invite's own problems plus the ones from signing in. */
export type JoinReason = "invalid" | "expired" | "used" | "revoked" | "wrong_email" | "rate" | "signin";
export const joinReasonKey = (r: unknown): JoinReason | "generic" =>
  r === "invalid" || r === "expired" || r === "used" || r === "revoked" || r === "wrong_email" || r === "rate" || r === "signin" ? r : "generic";

/** Where a signed-out person goes to sign in and comes back to the invite (the link itself stays the credential). */
export const signInHrefFor = (token: string): string => `/login?next=${encodeURIComponent(`/join/${token}`)}`;
