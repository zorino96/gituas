import { describe, expect, it } from "vitest";
import { LANGS } from "@/lib/i18n/lang";
import { teamWords } from "@/lib/i18n/team-words";
import {
  activityOf,
  ASSIGNABLE,
  daysLeft,
  errorKey,
  joinReasonKey,
  joinScreen,
  maskEmail,
  roleKey,
  sectionAllowed,
  signInHrefFor,
  TEAM_ERROR_KEYS,
  whatsappShareUrl,
} from "@/lib/workspace/team-ui";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe("last active", () => {
  it("is empty until the person first opens the workspace", () => {
    expect(activityOf(null, NOW)).toEqual({ kind: "never" });
    expect(activityOf("not a date", NOW)).toEqual({ kind: "never" });
  });
  it("reads now, minutes, hours and days", () => {
    expect(activityOf(ago(30_000), NOW)).toEqual({ kind: "now" });
    expect(activityOf(ago(5 * 60_000), NOW)).toEqual({ kind: "minutes", n: 5 });
    expect(activityOf(ago(3 * 3600_000), NOW)).toEqual({ kind: "hours", n: 3 });
    expect(activityOf(ago(50 * 3600_000), NOW)).toEqual({ kind: "days", n: 2 });
  });
  it("never goes negative when the clock is a little behind", () => {
    expect(activityOf(new Date(NOW + 60_000).toISOString(), NOW)).toEqual({ kind: "now" });
  });
});

describe("invite helpers", () => {
  it("counts the days an invite is still good for", () => {
    expect(daysLeft(new Date(NOW + 7 * 86400000).toISOString(), NOW)).toBe(7);
    expect(daysLeft(new Date(NOW + 3600_000).toISOString(), NOW)).toBe(1);
    expect(daysLeft(new Date(NOW - 1).toISOString(), NOW)).toBe(0);
  });
  it("masks an e-mail without hiding the domain", () => {
    expect(maskEmail("sara@gmail.com")).toBe("sa***@gmail.com");
    expect(maskEmail("a@x.io")).toBe("a***@x.io");
    expect(maskEmail("nope")).toBe("***");
  });
  it("builds a WhatsApp share address that carries the link whole", () => {
    const url = whatsappShareUrl("Join us", "https://gituas.com/join/gi_abc-_");
    expect(url.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(url.split("text=")[1])).toBe("Join us\nhttps://gituas.com/join/gi_abc-_");
  });
  it("sends a signed-out person to sign in and back to the invite", () => {
    expect(signInHrefFor("gi_x")).toBe("/login?next=%2Fjoin%2Fgi_x");
  });
});

describe("the invite page", () => {
  it("shows a problem first, then sign-in, then the accept button", () => {
    expect(joinScreen({ problem: true, signedIn: true })).toBe("problem");
    expect(joinScreen({ problem: false, signedIn: false })).toBe("signin");
    expect(joinScreen({ problem: false, signedIn: true })).toBe("accept");
  });
  it("words every refusal and falls back to a generic one", () => {
    for (const r of ["invalid", "expired", "used", "revoked", "wrong_email", "rate", "signin"] as const) expect(joinReasonKey(r)).toBe(r);
    expect(joinReasonKey("boom")).toBe("generic");
    expect(joinReasonKey(undefined)).toBe("generic");
  });
});

describe("roles in the card", () => {
  it("names the stored MEMBER role as staff and offers only staff and admin", () => {
    expect(roleKey("OWNER")).toBe("owner");
    expect(roleKey("ADMIN")).toBe("admin");
    expect(roleKey("MEMBER")).toBe("staff");
    expect(ASSIGNABLE).toEqual(["MEMBER", "ADMIN"]);
  });
  it("hides the settings pages from staff but not from admins, and shows everything while the role is unknown", () => {
    for (const href of ["/app/automation", "/app/products", "/app/autopilot", "/app/products/new"]) {
      expect(sectionAllowed("MEMBER", href)).toBe(false);
      expect(sectionAllowed("ADMIN", href)).toBe(true);
      expect(sectionAllowed("OWNER", href)).toBe(true);
      expect(sectionAllowed(null, href)).toBe(true);
    }
    for (const href of ["/app", "/app/publish", "/app/comments", "/app/messages", "/app/video", "/app/assistant", "/app/productsx"]) expect(sectionAllowed("MEMBER", href)).toBe(true);
  });
});

describe("words", () => {
  it("answers every server error code in all three languages", () => {
    for (const { lang } of LANGS) {
      const w = teamWords(lang);
      for (const k of TEAM_ERROR_KEYS) expect(w.errors[k].length, `${lang} ${k}`).toBeGreaterThan(5);
      expect(w.errors[errorKey("something new")]).toBe(w.errors.generic);
    }
  });
  it("words every invite problem, role and activity in all three languages", () => {
    for (const { lang } of LANGS) {
      const w = teamWords(lang);
      for (const r of ["invalid", "expired", "used", "revoked", "wrong_email", "rate", "signin", "generic"] as const) expect(w.join.problems[r].length).toBeGreaterThan(5);
      for (const k of ["owner", "admin", "staff"] as const) {
        expect(w.roles[k].length).toBeGreaterThan(1);
        expect(w.roleHelp[k].length).toBeGreaterThan(5);
      }
      expect(w.lastActive.minutes(5)).toContain("5");
      expect(w.lastActive.hours(3)).toContain("3");
      expect(w.lastActive.days(2)).toContain("2");
      expect(w.join.title("Shop")).toContain("Shop");
      expect(w.removeAsk("Sara")).toContain("Sara");
      expect(w.emailSent("a@b.c")).toContain("a@b.c");
    }
  });
  it("keeps the three languages the same shape", () => {
    const shape = (v: unknown): unknown => (v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : typeof v);
    expect(shape(teamWords("ar"))).toEqual(shape(teamWords("ckb")));
    expect(shape(teamWords("en"))).toEqual(shape(teamWords("ckb")));
  });
});
