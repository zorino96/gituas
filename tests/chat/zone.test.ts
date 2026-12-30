import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

// The chat and /mcp on the workspace's clock. Outside withZone, and for a workspace on Baghdad time, every text is what it was.

const db = vi.hoisted(() => ({ scheduledPost: { findMany: vi.fn(), count: vi.fn(async () => 1) }, membership: { findFirst: vi.fn() }, mcpApiKey: { findUnique: vi.fn(), update: vi.fn(async () => ({})) } }));
const currentWorkspace = vi.hoisted(() => vi.fn());
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "u1" } }) }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/workspace/team-active", () => ({ touchActive: vi.fn() }));
vi.mock("@/lib/chat/enabled", () => ({ chatEnabled: () => true }));
vi.mock("@/app/app/data", async (real) => ({ ...(await real<object>()), currentWorkspace }));
vi.mock("@/lib/i18n", async (real) => ({ ...(await real<object>()), getLang: async () => "en" }));

import { SCHEMAS } from "@/lib/assistant/tools";
import { toolSpecs } from "@/lib/chat/registry";
import { actorFromSession } from "@/lib/chat/session";
import { systemPrompt, type SystemInput } from "@/lib/chat/system";
import { ALL_TOOLS } from "@/lib/chat/tools";
import { baghdadIso, localIso, parseSince, startOfBaghdadDay, startOfToday } from "@/lib/chat/tools/reads-shared";
import { authenticate, type McpAuth } from "@/lib/mcp/auth";
import { handleMcp } from "@/lib/mcp/server";
import { whenToLocal } from "@/lib/mcp/tools/writes";
import { currentZone, withZone } from "@/lib/zone-scope";

const BERLIN = "Europe/Berlin";
const at = Date.parse("2026-12-10T22:30:00Z");

describe("the zone of the work being done", () => {
  it("is Baghdad unless set, and parallel work keeps its own", async () => {
    expect(currentZone()).toBe("Asia/Baghdad");
    const seen = (zone?: string) => withZone(zone, async () => (await new Promise((r) => setTimeout(r, 2)), currentZone()));
    expect(await Promise.all([seen(BERLIN), seen(), seen("Asia/Dubai")])).toEqual([BERLIN, "Asia/Baghdad", "Asia/Dubai"]);
  });
  it("is the clock of the times, of today and of the dates the model writes", async () => {
    expect([localIso(at), startOfToday(at), parseSince("2026-12-10")?.toISOString(), parseSince("2026-12-10T09:00")?.toISOString()]).toEqual([baghdadIso(at), startOfBaghdadDay(at), "2026-12-09T21:00:00.000Z", "2026-12-10T06:00:00.000Z"]);
    await withZone(BERLIN, async () => {
      expect(localIso(at)).toBe("2026-12-10T23:30:00+01:00");
      expect(localIso("2026-07-01T10:00:00Z")).toBe("2026-07-01T12:00:00+02:00");
      expect([localIso(null), localIso(""), localIso("no date")]).toEqual([null, null, null]);
      expect(new Date(startOfToday(at)).toISOString()).toBe("2026-12-09T23:00:00.000Z");
      expect(parseSince("2026-12-10")?.toISOString()).toBe("2026-12-09T23:00:00.000Z");
      expect(parseSince("2026-12-10T09:00")?.toISOString()).toBe("2026-12-10T08:00:00.000Z");
      expect(parseSince("2026-12-10T09:00:00+03:00")?.toISOString()).toBe("2026-12-10T06:00:00.000Z");
      expect([parseSince("2027-03-28T02:30"), parseSince("2026-02-30")]).toEqual([null, null]);
      // A billing day stays Baghdad's whatever the workspace's clock.
      expect(baghdadIso(at)).toBe("2026-12-11T01:30:00+03:00");
    });
  });
});

describe("what the chat's model is told", () => {
  const input: SystemInput = { lang: "en", uiNames: {}, state: {}, features: {} as never, attachments: [], buttons: { confirm: "Yes", cancel: "No" }, nowBaghdad: "2026-12-10 23:30" };
  it("names the zone of NOW", () => {
    expect(systemPrompt(input)).toContain("\nNOW (Baghdad): 2026-12-10 23:30\n");
    expect(systemPrompt({ ...input, zone: "Asia/Baghdad" })).toBe(systemPrompt(input));
    expect(systemPrompt({ ...input, zone: BERLIN })).toBe(systemPrompt(input).replace("NOW (Baghdad)", "NOW (Europe/Berlin)"));
  });
  it("names the zone in the tools that take or return a time, and leaves the city of Baghdad alone", () => {
    const plain = toolSpecs(ALL_TOOLS);
    const moved = toolSpecs(ALL_TOOLS, BERLIN);
    expect(toolSpecs(ALL_TOOLS, "Asia/Baghdad")).toEqual(plain);
    const changed = plain.filter((s, i) => JSON.stringify(s) !== JSON.stringify(moved[i])).map((s) => s.function.name);
    expect(changed).toEqual(expect.arrayContaining(["schedule_post", "list_scheduled_posts", "set_daily_video"]));
    for (const s of moved) expect(s.function.description, s.function.name).not.toMatch(/Baghdad( wall-clock)? time/);
    expect(moved.find((s) => s.function.name === "schedule_post")!.function.description).toContain("when: Europe/Berlin wall-clock time as YYYY-MM-DDTHH:mm");
  });
  it("shows the plain form of `when`, while the offset of a repeated hour passes", () => {
    const when = (z.toJSONSchema(SCHEMAS.schedule_post, { io: "input" }) as unknown as { properties: { when: { pattern: string } } }).properties.when;
    expect(when.pattern).toBe("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$");
    const ok = (v: string) => SCHEMAS.schedule_post.safeParse({ caption: "x", targets: ["FB"], when: v }).success;
    expect([ok("2026-10-25T02:30"), ok("2026-10-25T02:30+01:00"), ok("2026-10-25 02:30"), ok("2026-10-25T02:30Z")]).toEqual([true, true, false, false]);
  });
  it("gets the zone from the workspace; a Baghdad one leaves the actor as it was", async () => {
    const ws = { id: "t1", name: "Shop", role: "OWNER", kind: "MERCHANT" };
    currentWorkspace.mockResolvedValue({ ...ws, region: "outside", timeZone: BERLIN });
    expect(await actorFromSession()).toMatchObject({ ok: true, actor: { zone: BERLIN } });
    for (const w of [{ region: "iraq", timeZone: BERLIN }, { region: null, timeZone: null }]) {
      currentWorkspace.mockResolvedValue({ ...ws, ...w });
      expect(await actorFromSession()).toEqual({ ok: true, actor: { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en" }, workspaceName: "Shop" });
    }
  });
});

describe("/mcp", () => {
  const NOW = Date.parse("2026-10-20T10:00:00Z");
  it("reads `when` on the workspace's clock, keeps an offset, and tells the two passes of a repeated hour apart", () => {
    const local = (v: string, now = NOW) => whenToLocal(v, now, BERLIN);
    expect(local("2026-10-24T19:00")).toEqual({ ok: true, local: "2026-10-24T19:00" });
    expect(local("2026-10-24T19:00:00+03:00")).toEqual({ ok: true, local: "2026-10-24T18:00" });
    expect(local("2026-10-25T02:30")).toEqual({ ok: true, local: "2026-10-25T02:30" });
    expect(local("2026-10-25T02:30+02:00")).toEqual({ ok: true, local: "2026-10-25T02:30" });
    expect(local("2026-10-25T02:30+01:00")).toEqual({ ok: true, local: "2026-10-25T02:30+01:00" });
    const march = Date.parse("2027-03-20T10:00:00Z");
    expect(local("2027-03-28T02:30", march)).toEqual({ ok: false, sentence: expect.stringContaining("does not exist on that day in Europe/Berlin") });
    expect(local("soon")).toEqual({ ok: false, sentence: "when must be an ISO time such as 2026-12-05T18:00 (Europe/Berlin time unless it carries an offset)." });
    expect(whenToLocal("soon", NOW)).toEqual({ ok: false, sentence: "when must be an ISO time such as 2026-12-05T18:00 (Baghdad time unless it carries an offset)." });
  });

  it("carries the zone of the token's workspace, and nothing extra on Baghdad time", async () => {
    db.mcpApiKey.findUnique.mockResolvedValue({ id: "k1", userId: "u1", tenantId: "t1", scopes: "read", revokedAt: null, expiresAt: null });
    const req = () => new Request("https://gituas.com/mcp", { headers: { authorization: "Bearer gk_12345678" } });
    const member = (tenant: object) => db.membership.findFirst.mockResolvedValue({ role: "OWNER", tenant: { kind: "MERCHANT", ...tenant } });
    member({ region: "unknown", timeZone: BERLIN });
    expect((await authenticate(req()))?.zone).toBe(BERLIN);
    member({ region: "iraq", timeZone: null });
    expect(await authenticate(req())).toEqual({ kind: "key", id: "k1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read"] });
  });

  it("lists scheduled posts on that clock, end to end", async () => {
    db.scheduledPost.findMany.mockResolvedValue([{ id: "p1", runAt: new Date("2026-12-20T18:00:00Z"), input: { caption: "Hi", targets: ["FB"] }, status: "PENDING", lastError: null }]);
    const list = async (o: Partial<McpAuth>) => {
      const auth: McpAuth = { kind: "key", id: "k1", userId: "u1", tenantId: "t1", role: "OWNER", scopes: ["read"], ...o };
      const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_scheduled_posts", arguments: {} } });
      const res = await handleMcp(new Request("https://gituas.com/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body }), auth);
      return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0].text;
    };
    const iraq = await list({});
    expect(iraq).toContain("2026-12-20T21:00:00+03:00");
    expect(iraq).not.toContain("timeZone");
    const berlin = await list({ zone: BERLIN });
    expect(berlin).toContain("2026-12-20T19:00:00+01:00");
    expect(berlin).toContain('"timeZone":"Europe/Berlin"');
  });
});
