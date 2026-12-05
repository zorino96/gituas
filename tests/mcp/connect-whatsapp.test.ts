import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// WhatsApp through an MCP connect link: WhatsApp is not OAuth (Meta Embedded Signup runs on /app/whatsapp and works on the
// ACTIVE workspace), so the link's button makes THE LINK'S workspace the active one and opens that page. The link code is real;
// the database, the session and the workspace cookie are small fakes.

type Row = Record<string, any>;
const h = vi.hoisted(() => ({
  userId: "u1" as string | null,
  links: [] as Row[],
  members: [] as Row[],
  remembered: [] as string[],
  redirected: [] as string[],
  seq: 0,
}));

vi.mock("@/auth", () => ({ auth: async () => (h.userId ? { user: { id: h.userId } } : null) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    h.redirected.push(to);
    throw new Error("NEXT_REDIRECT");
  },
}));
// The link page frame pulls in fonts, CSS and the language switch; only linkProblem is used here.
vi.mock("@/app/app/fonts", () => ({ gmFontVars: "" }));
vi.mock("@/app/app/lang-switch", () => ({ LangSwitch: () => null }));
vi.mock("@/lib/i18n", () => ({ dirOf: () => "rtl", getLang: async () => "ckb" }));
vi.mock("@/app/app/data", () => ({ rememberWorkspace: async (id: string) => void h.remembered.push(id) }));
vi.mock("@/lib/db", () => ({
  db: {
    mcpLink: {
      create: async ({ data }: { data: Row }) => void h.links.push({ id: `l${++h.seq}`, usedAt: null, createdAt: new Date(), ...data }),
      findUnique: async ({ where }: { where: Row }) => h.links.find((l) => l.tokenHash === where.tokenHash) ?? null,
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const hit = h.links.filter((l) => l.id === where.id && !l.usedAt && (!where.expiresAt || l.expiresAt > where.expiresAt.gt));
        for (const l of hit) Object.assign(l, data);
        return { count: hit.length };
      },
    },
    membership: { findFirst: async ({ where }: { where: Row }) => h.members.find((m) => m.userId === where.userId && m.tenantId === where.tenantId) ?? null },
  },
}));

import { continueConnectAction } from "@/app/mcp-link/connect/actions";
import { linkProblem } from "@/app/mcp-link/shell";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { createLink } from "@/lib/mcp/links";

const tokenOf = (url: string) => new URL(url).searchParams.get("t")!;
const single = async (platform: string, provider: string, tenantId = "t1") =>
  tokenOf((await createLink({ purpose: "connect", userId: "u1", tenantId, payload: { platform, provider } })).url);
const hub = async (tenantId = "t1") => tokenOf((await createLink({ purpose: "connect", userId: "u1", tenantId, payload: {} })).url);
/** Runs the action; a redirect (thrown, as in Next) counts as the success path. */
const press = async (token: string, hubPlatform?: string) => {
  try {
    return await continueConnectAction(token, hubPlatform);
  } catch (e) {
    if ((e as Error).message !== "NEXT_REDIRECT") throw e;
    return "redirected" as const;
  }
};

beforeEach(() => {
  process.env.AUTH_SECRET = "test-secret";
  h.userId = "u1";
  h.links.length = 0;
  h.remembered.length = 0;
  h.redirected.length = 0;
  h.members.length = 0;
  // The person belongs to two shops; t2 is the one their cookie would open otherwise.
  h.members.push({ userId: "u1", tenantId: "t1", role: "OWNER", tenant: { kind: "MERCHANT" } });
  h.members.push({ userId: "u1", tenantId: "t2", role: "OWNER", tenant: { kind: "MERCHANT" } });
});

describe("WhatsApp connect link", () => {
  it("uses a single WhatsApp link up, makes the link's workspace active, and opens the WhatsApp page", async () => {
    const t = await single("whatsapp", "META_WHATSAPP", "t1");
    expect(await press(t)).toBe("redirected");
    expect(h.remembered).toEqual(["t1"]);
    expect(h.redirected).toEqual(["/app/whatsapp?from=mcp"]);
    expect(h.links[0].usedAt).toBeInstanceOf(Date);
    // One use only.
    expect(await press(t)).toEqual({ ok: false });
    expect(h.remembered).toEqual(["t1"]);
  });

  it("switches to the link's workspace, never another one the person belongs to", async () => {
    const t = await single("whatsapp", "META_WHATSAPP", "t2");
    expect(await press(t)).toBe("redirected");
    expect(h.remembered).toEqual(["t2"]);
  });

  it("from the hub opens the WhatsApp page for the hub's workspace without using the hub link up", async () => {
    const t = await hub("t2");
    expect(await press(t, "whatsapp")).toBe("redirected");
    expect(h.remembered).toEqual(["t2"]);
    expect(h.redirected).toEqual([`/app/whatsapp?from=mcp&back=${encodeURIComponent(`/mcp-link/connect?t=${t}`)}`]);
    expect(h.links[0].usedAt).toBeNull();
  });

  it("refuses a role that may not configure, a news desk, a non-member and another person, and switches nothing", async () => {
    h.members[0].role = "EDITOR";
    expect(await press(await single("whatsapp", "META_WHATSAPP"))).toEqual({ ok: false });
    expect(await press(await hub(), "whatsapp")).toEqual({ ok: false });
    h.members[0].role = "OWNER";
    h.members[0].tenant.kind = "NEWS";
    expect(await press(await single("whatsapp", "META_WHATSAPP"))).toEqual({ ok: false });
    expect(await press(await hub(), "whatsapp")).toEqual({ ok: false });
    expect(await press(await single("whatsapp", "META_WHATSAPP", "t9"))).toEqual({ ok: false });
    const t = await single("whatsapp", "META_WHATSAPP");
    h.userId = "u2";
    expect(await press(t)).toEqual({ ok: false });
    h.userId = null;
    expect(await press(t)).toEqual({ ok: false });
    expect(h.remembered).toEqual([]);
    expect(h.redirected).toEqual([]);
  });

  it("leaves the OAuth platforms on their connect start", async () => {
    expect(await press(await single("facebook", "META_FACEBOOK"))).toBe("redirected");
    expect(await press(await hub(), "youtube")).toBe("redirected");
    expect(h.redirected[0]).toBe(`/api/oauth/meta_facebook/start?next=${encodeURIComponent("/app/mcp-done")}`);
    expect(h.redirected[1]).toMatch(/^\/api\/oauth\/youtube\/start\?next=/);
  });

  it("an unknown hub platform is refused", async () => {
    expect(await press(await hub(), "myspace")).toEqual({ ok: false });
    expect(h.remembered).toEqual([]);
  });
});

describe("link words", () => {
  it("says a role may not connect, and explains WhatsApp needs the phone, in all three languages", () => {
    for (const l of ["ckb", "ar", "en"] as const) {
      const w = mcpWords(l);
      expect(renderToStaticMarkup(linkProblem(l, "not_allowed"))).toContain(w.back.notAllowed);
      expect(w.link.whatsappHint).toMatch(/QR/);
      expect(w.link.whatsappHint).toMatch(/SMS/);
    }
  });
});
