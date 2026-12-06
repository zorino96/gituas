import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn() },
  conversationMessage: { findFirst: vi.fn(), create: vi.fn() },
  auditLog: { create: vi.fn() },
  pauseThread: vi.fn(),
  accountFor: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: { store: h.store, conversationMessage: h.conversationMessage, auditLog: h.auditLog } }));
vi.mock("@/lib/shop/pause", () => ({ pauseThread: h.pauseThread }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: h.accountFor }));

import { waTemplateAr, waTemplateCkb, waTemplateEn, waTemplateError } from "@/lib/i18n/wa-template";
import { buildTemplate, cleanParam, placeholders, renderTemplate, shapeOfTemplate } from "@/lib/whatsapp/template-rules";
import { listWaTemplatesFor, previewWaTemplate, sendWaTemplateMessage } from "@/lib/whatsapp/template-send";

const STORE = { id: "S1", tenantId: "T1", fbPageId: null, igUserId: null, waPhoneNumberId: "PN1", waBusinessId: "WABA1" };
const BUYER = "9647701112222";

const POSITIONAL = {
  id: "1", name: "order_shipped", language: "ar", category: "UTILITY", status: "APPROVED",
  components: [{ type: "BODY", text: "Hi {{1}}, order {{2}} is on its way." }, { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "ok" }] }],
};
const NAMED = {
  id: "2", name: "hello_named", language: "en", category: "UTILITY", status: "APPROVED", parameter_format: "NAMED",
  components: [{ type: "BODY", text: "Hi {{first_name}}, see you on {{day}}. {{first_name}}!" }],
};
const PLAIN = { id: "3", name: "plain", language: "ar", category: "UTILITY", status: "APPROVED", components: [{ type: "BODY", text: "Hello" }] };
const PENDING = { ...PLAIN, id: "4", name: "pending_one", status: "PENDING" };
const MEDIA = { id: "5", name: "with_image", language: "ar", category: "MARKETING", status: "APPROVED", components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "Hi {{1}}" }] };
const URLVAR = { id: "6", name: "track", language: "ar", category: "UTILITY", status: "APPROVED", components: [{ type: "BODY", text: "Track {{1}}" }, { type: "BUTTONS", buttons: [{ type: "URL", url: "https://x.com/{{1}}", text: "t" }] }] };

let sent: { url: string; body: any }[];
function stubGraph(templates: unknown[] = [POSITIONAL, NAMED, PLAIN, PENDING, MEDIA, URLVAR], listOk = true) {
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("message_templates")) {
        return listOk ? new Response(JSON.stringify({ data: templates }), { status: 200 }) : new Response(JSON.stringify({ error: { code: 1, message: "boom" } }), { status: 500 });
      }
      sent.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
      return new Response(JSON.stringify({ messages: [{ id: "wamid.T1" }], contacts: [{ wa_id: BUYER }] }), { status: 200 });
    }),
  );
}

beforeEach(() => {
  h.store.findFirst.mockResolvedValue(STORE);
  h.accountFor.mockResolvedValue({ accountId: "PN1", token: "TOK", platform: "WHATSAPP", tenantId: "T1" });
  h.conversationMessage.findFirst.mockResolvedValue({ content: "do you have this" });
  h.conversationMessage.create.mockResolvedValue({});
  h.auditLog.create.mockResolvedValue({});
  h.pauseThread.mockResolvedValue(undefined);
  stubGraph();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("template rules", () => {
  it("reads positional and named variables in order", () => {
    expect(placeholders("a {{2}} b {{1}} {{2}}")).toEqual(["2", "1"]);
    const p = shapeOfTemplate(POSITIONAL.components);
    expect(p).toMatchObject({ vars: ["1", "2"], named: false, sendable: true });
    const n = shapeOfTemplate(NAMED.components, "NAMED");
    expect(n).toMatchObject({ vars: ["first_name", "day"], named: true, sendable: true });
  });

  it("marks templates this app cannot fill", () => {
    expect(shapeOfTemplate(MEDIA.components)).toMatchObject({ sendable: false, why: "header_media" });
    expect(shapeOfTemplate([{ type: "HEADER", format: "TEXT", text: "Hi {{1}}" }, { type: "BODY", text: "x" }])).toMatchObject({ sendable: false, why: "header_variable" });
    expect(shapeOfTemplate(URLVAR.components)).toMatchObject({ sendable: false, why: "button_value" });
    expect(shapeOfTemplate([{ type: "BODY", text: "{{1}} {{3}}" }])).toMatchObject({ sendable: false, why: "variables" });
    expect(shapeOfTemplate([{ type: "CAROUSEL" }, { type: "BODY", text: "x" }])).toMatchObject({ sendable: false, why: "component" });
    expect(shapeOfTemplate([{ type: "BODY", text: "Hi" }, { type: "BUTTONS", buttons: [{ type: "URL", url: "https://x.com", text: "t" }, { type: "PHONE_NUMBER" }] }]).sendable).toBe(true);
  });

  it("cleans a value the way WhatsApp wants", () => {
    expect(cleanParam("  Ali\nKarim\t ")).toBe("Ali Karim");
    expect(cleanParam("a          b")).toBe("a    b");
    expect(cleanParam("   ")).toBeNull();
    expect(cleanParam(5)).toBeNull();
    expect(cleanParam("x".repeat(513))).toBeNull();
  });

  it("builds a body component, named or positional, and renders the text", () => {
    const pos = buildTemplate("t", "ar", shapeOfTemplate(POSITIONAL.components), ["Ali", "#12"]);
    expect(pos).toMatchObject({ ok: true, rendered: "Hi Ali, order #12 is on its way." });
    expect((pos as any).template).toEqual({ name: "t", language: { code: "ar" }, components: [{ type: "body", parameters: [{ type: "text", text: "Ali" }, { type: "text", text: "#12" }] }] });
    const named = buildTemplate("t", "en", shapeOfTemplate(NAMED.components, "NAMED"), ["Sara", "Friday"]) as any;
    expect(named.rendered).toBe("Hi Sara, see you on Friday. Sara!");
    expect(named.template.components[0].parameters).toEqual([{ type: "text", parameter_name: "first_name", text: "Sara" }, { type: "text", parameter_name: "day", text: "Friday" }]);
  });

  it("sends a template without variables exactly as before (no components)", () => {
    const b = buildTemplate("plain", "ar", shapeOfTemplate(PLAIN.components)) as any;
    expect(b.template).toEqual({ name: "plain", language: { code: "ar" } });
  });

  it("refuses a wrong number of values, an empty value and an unsendable template", () => {
    const s = shapeOfTemplate(POSITIONAL.components);
    expect(buildTemplate("t", "ar", s, ["Ali"])).toEqual({ ok: false, reason: "count", expected: 2 });
    expect(buildTemplate("t", "ar", s, ["Ali", " "])).toEqual({ ok: false, reason: "param" });
    expect(buildTemplate("t", "ar", shapeOfTemplate(MEDIA.components), ["x"])).toMatchObject({ ok: false, reason: "unsupported", why: "header_media" });
    expect(renderTemplate(s, ["A", "B"])).toBe("Hi A, order B is on its way.");
  });
});

describe("sendWaTemplateMessage", () => {
  it("sends a template with values, stores it, pauses the bot and audits without the values", async () => {
    const r = await sendWaTemplateMessage({ tenantId: "T1", to: BUYER, name: "order_shipped", language: "ar", params: ["Ali", "#12"] });
    expect(r).toMatchObject({ ok: true, id: "wamid.T1", rendered: "Hi Ali, order #12 is on its way." });
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toMatchObject({ type: "template", to: BUYER, template: { name: "order_shipped", language: { code: "ar" }, components: [{ type: "body", parameters: [{ text: "Ali" }, { text: "#12" }] }] } });
    expect(h.conversationMessage.create.mock.calls[0][0].data.content).toBe("[template] order_shipped");
    expect(h.pauseThread).toHaveBeenCalledWith("T1", "WHATSAPP", BUYER);
    const audit = h.auditLog.create.mock.calls[0][0].data;
    expect(audit).toMatchObject({ action: "app.whatsapp_template_send", metadata: { variables: 2 } });
    expect(JSON.stringify(audit)).not.toContain("Ali");
  });

  it("still sends outside the 24-hour window (that is what templates are for)", async () => {
    h.conversationMessage.findFirst.mockResolvedValue({ content: "an old message" });
    const r = await sendWaTemplateMessage({ tenantId: "T1", to: BUYER, name: "plain", language: "ar" });
    expect(r.ok).toBe(true);
    expect(sent[0].body.template).toEqual({ name: "plain", language: { code: "ar" } });
  });

  it("refuses a buyer who never wrote first (opt-in)", async () => {
    h.conversationMessage.findFirst.mockResolvedValue(null);
    expect(await sendWaTemplateMessage({ tenantId: "T1", to: BUYER, name: "plain", language: "ar" })).toEqual({ ok: false, reason: "not_opted_in" });
    expect(sent).toHaveLength(0);
  });

  it("never writes to a buyer whose newest message is STOP, and does not even ask Meta", async () => {
    h.conversationMessage.findFirst.mockResolvedValue({ content: "STOP" });
    expect(await sendWaTemplateMessage({ tenantId: "T1", to: BUYER, name: "plain", language: "ar" })).toEqual({ ok: false, reason: "opted_out" });
    expect((fetch as any).mock.calls).toHaveLength(0);
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
  });

  it("refuses an unknown, unapproved or unsendable template and wrong values before Meta is asked to send", async () => {
    const base = { tenantId: "T1", to: BUYER, language: "ar" };
    expect(await sendWaTemplateMessage({ ...base, name: "nope" })).toMatchObject({ reason: "not_found" });
    expect(await sendWaTemplateMessage({ ...base, name: "pending_one" })).toMatchObject({ reason: "not_approved" });
    expect(await sendWaTemplateMessage({ ...base, name: "with_image", params: ["x"] })).toMatchObject({ reason: "unsupported", why: "header_media" });
    expect(await sendWaTemplateMessage({ ...base, name: "order_shipped", params: ["only one"] })).toMatchObject({ reason: "count", expected: 2 });
    expect(await sendWaTemplateMessage({ ...base, name: "order_shipped", params: ["a", ""] })).toMatchObject({ reason: "param" });
    expect(sent).toHaveLength(0);
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
  });

  it("when the list cannot be read: a plain template goes as before, one with values is not guessed", async () => {
    stubGraph([], false);
    expect(await sendWaTemplateMessage({ tenantId: "T1", to: BUYER, name: "plain", language: "ar" })).toMatchObject({ ok: true });
    expect(sent[0].body.template).toEqual({ name: "plain", language: { code: "ar" } });
    expect(await sendWaTemplateMessage({ tenantId: "T1", to: BUYER, name: "order_shipped", language: "ar", params: ["a", "b"] })).toMatchObject({ ok: false, reason: "list_failed" });
  });

  it("is not_connected without a WhatsApp number, and a Meta refusal is recorded as failed (nothing stored)", async () => {
    h.store.findFirst.mockResolvedValue(null);
    expect(await sendWaTemplateMessage({ tenantId: "T1", to: BUYER, name: "plain", language: "ar" })).toEqual({ ok: false, reason: "not_connected" });
    h.store.findFirst.mockResolvedValue(STORE);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).includes("message_templates") ? new Response(JSON.stringify({ data: [PLAIN] }), { status: 200 }) : new Response(JSON.stringify({ error: { code: 132000, message: "params" } }), { status: 400 }))));
    const r = await sendWaTemplateMessage({ tenantId: "T1", to: BUYER, name: "plain", language: "ar" });
    expect(r).toMatchObject({ ok: false, reason: "failed" });
    expect(h.conversationMessage.create).not.toHaveBeenCalled();
  });
});

describe("list and preview", () => {
  it("lists templates with their variables and whether they can be sent", async () => {
    const r = await listWaTemplatesFor("T1");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.templates.find((x) => x.name === "order_shipped")).toMatchObject({ status: "APPROVED", vars: ["1", "2"], sendable: true });
      expect(r.templates.find((x) => x.name === "with_image")).toMatchObject({ sendable: false, why: "header_media" });
      expect(r.templates.find((x) => x.name === "pending_one")?.status).toBe("PENDING");
    }
  });

  it("previews the filled text without sending", async () => {
    expect(await previewWaTemplate({ tenantId: "T1", name: "order_shipped", language: "ar", params: ["Ali", "7"] })).toEqual({ ok: true, rendered: "Hi Ali, order 7 is on its way." });
    expect(sent).toHaveLength(0);
  });
});

describe("words", () => {
  const shared = { notOptedIn: "NOOPT", optedOut: "STOPPED", notConnected: "NOCONN", failed: (w: string) => `F:${w}` };
  it("has the same keys in ckb, ar and en and an error for every reason", () => {
    expect(Object.keys(waTemplateAr).sort()).toEqual(Object.keys(waTemplateCkb).sort());
    expect(Object.keys(waTemplateEn).sort()).toEqual(Object.keys(waTemplateCkb).sort());
    expect(Object.keys(waTemplateAr.notSendable).sort()).toEqual(Object.keys(waTemplateCkb.notSendable).sort());
    expect(Object.keys(waTemplateEn.errors).sort()).toEqual(Object.keys(waTemplateCkb.errors).sort());
    for (const reason of ["not_connected", "not_opted_in", "opted_out", "list_failed", "not_found", "not_approved", "unsupported", "count", "param", "too_long", "failed"]) {
      for (const c of [waTemplateCkb, waTemplateAr, waTemplateEn]) expect(waTemplateError({ reason, expected: 2, error: "x" }, c, shared)).toBeTruthy();
    }
    expect(waTemplateError({ reason: "opted_out" }, waTemplateEn, shared)).toBe("STOPPED");
    expect(waTemplateError({ reason: "count", expected: 2 }, waTemplateEn, shared)).toBe("This template needs 2 values.");
  });
});
