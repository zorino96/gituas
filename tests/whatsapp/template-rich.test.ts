import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: { findFirst: vi.fn() },
  auditLog: { create: vi.fn(), count: vi.fn(), findMany: vi.fn() },
  accountFor: vi.fn(),
  head: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: { store: h.store, auditLog: h.auditLog } }));
vi.mock("@/lib/shop/meta-client", () => ({ accountFor: h.accountFor }));
vi.mock("@/lib/shop/pause", () => ({ pauseThread: vi.fn() }));
vi.mock("@/lib/storage", () => ({ head: h.head, isStorageHost: (host: string) => host === "media.gituas.com" }));

import { waRichAr, waRichCkb, waRichEn, waRichError } from "@/lib/i18n/wa-template-rich";
import { buildRichComponents, cleanRichInput, emptyRichInput, inputFromComponents, richEditable, type RichInput } from "@/lib/whatsapp/template-create-rules";
import { recordTemplateEvent, templateNews } from "@/lib/whatsapp/template-events";
import { checkSample, createRichTemplate, deleteWaTemplate, editRichTemplate } from "@/lib/whatsapp/template-manage";
import { parseWaPayload } from "@/lib/whatsapp/webhook";

const base = (over: Partial<RichInput> = {}): RichInput => ({ ...emptyRichInput(), body: "Hi {{1}}, order {{2}} is ready.", examples: { "1": "Ava", "2": "A-100" }, ...over });

describe("buildRichComponents", () => {
  it("builds body examples for positional variables", () => {
    const r = buildRichComponents(base(), null);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.parameterFormat).toBe("POSITIONAL");
    expect(r.components).toEqual([{ type: "BODY", text: "Hi {{1}}, order {{2}} is ready.", example: { body_text: [["Ava", "A-100"]] } }]);
  });

  it("builds named variables with their own examples", () => {
    const r = buildRichComponents({ ...base(), body: "Hi {{first_name}}, {{day}}", examples: { first_name: "Ava", day: "Monday" } }, null);
    expect(r.ok && r.parameterFormat).toBe("NAMED");
    expect(r.ok && r.components[0]).toEqual({ type: "BODY", text: "Hi {{first_name}}, {{day}}", example: { body_text_named_params: [{ param_name: "first_name", example: "Ava" }, { param_name: "day", example: "Monday" }] } });
  });

  it("refuses a missing example, gaps, mixed formats and long text", () => {
    expect(buildRichComponents(base({ examples: { "1": "Ava" } }), null)).toMatchObject({ ok: false, reason: "example_missing", detail: "2" });
    expect(buildRichComponents({ ...base(), body: "Hi {{1}} {{3}}" }, null)).toMatchObject({ ok: false, reason: "variables" });
    expect(buildRichComponents({ ...base(), body: "Hi {{1}} {{name}}" }, null)).toMatchObject({ ok: false, reason: "mixed_format" });
    expect(buildRichComponents({ ...base(), body: "Hi {{Name}}", examples: { Name: "x" } }, null)).toMatchObject({ ok: false, reason: "variables" });
    expect(buildRichComponents({ ...base(), body: "" }, null)).toMatchObject({ ok: false, reason: "body_empty" });
    expect(buildRichComponents({ ...base(), body: "a".repeat(1025) }, null)).toMatchObject({ ok: false, reason: "body_too_long" });
  });

  it("builds a text header with a variable, a media header and a footer", () => {
    const text = buildRichComponents(base({ header: "text", headerText: "Order {{1}}", headerExample: "A-1", footer: "Thanks" }), null);
    expect(text.ok && text.components[0]).toEqual({ type: "HEADER", format: "TEXT", text: "Order {{1}}", example: { header_text: ["A-1"] } });
    expect(text.ok && text.components[2]).toEqual({ type: "FOOTER", text: "Thanks" });
    expect(buildRichComponents(base({ header: "text", headerText: "Order {{1}}" }), null)).toMatchObject({ ok: false, reason: "example_missing" });
    expect(buildRichComponents(base({ header: "text", headerText: "{{1}} {{2}}" }), null)).toMatchObject({ ok: false, reason: "header_variables" });
    expect(buildRichComponents(base({ header: "text", headerText: "x".repeat(61) }), null)).toMatchObject({ ok: false, reason: "header_too_long" });
    expect(buildRichComponents(base({ header: "IMAGE" }), null)).toMatchObject({ ok: false, reason: "header_media_missing" });
    const media = buildRichComponents(base({ header: "IMAGE" }), "4::abc");
    expect(media.ok && media.components[0]).toEqual({ type: "HEADER", format: "IMAGE", example: { header_handle: ["4::abc"] } });
    expect(buildRichComponents(base({ footer: "Hi {{1}}" }), null)).toMatchObject({ ok: false, reason: "footer_variables" });
    expect(buildRichComponents(base({ footer: "x".repeat(61) }), null)).toMatchObject({ ok: false, reason: "footer_too_long" });
  });

  it("checks the buttons", () => {
    const q = { type: "quick_reply" as const, text: "Yes", value: "", example: "" };
    const url = { type: "url" as const, text: "Track", value: "https://x.com/t/{{1}}", example: "https://x.com/t/abc" };
    const phone = { type: "phone" as const, text: "Call", value: "+964 750 123 4567", example: "" };
    const ok = buildRichComponents(base({ buttons: [url, phone, q] }), null);
    expect(ok.ok && ok.components[1]).toEqual({
      type: "BUTTONS",
      buttons: [
        { type: "URL", text: "Track", url: "https://x.com/t/{{1}}", example: ["https://x.com/t/abc"] },
        { type: "PHONE_NUMBER", text: "Call", phone_number: "9647501234567" },
        { type: "QUICK_REPLY", text: "Yes" },
      ],
    });
    expect(buildRichComponents(base({ buttons: [q, url, { ...q, text: "No" }] }), null)).toMatchObject({ ok: false, reason: "button_order" });
    expect(buildRichComponents(base({ buttons: [{ ...url, example: "https://other.com/abc" }] }), null)).toMatchObject({ ok: false, reason: "button_url_example" });
    expect(buildRichComponents(base({ buttons: [{ ...url, value: "ftp://x.com" }] }), null)).toMatchObject({ ok: false, reason: "button_url" });
    expect(buildRichComponents(base({ buttons: [{ ...url, value: "https://x.com/{{1}}/more" }] }), null)).toMatchObject({ ok: false, reason: "button_url" });
    expect(buildRichComponents(base({ buttons: [{ ...phone, value: "12" }] }), null)).toMatchObject({ ok: false, reason: "button_phone" });
    expect(buildRichComponents(base({ buttons: [{ ...q, text: "x".repeat(26) }] }), null)).toMatchObject({ ok: false, reason: "button_text" });
    expect(buildRichComponents(base({ buttons: [url, url, url] }), null)).toMatchObject({ ok: false, reason: "button_count" });
    expect(buildRichComponents(base({ buttons: Array.from({ length: 11 }, () => q) }), null)).toMatchObject({ ok: false, reason: "button_count" });
  });

  it("reads a listed template back into the form and knows what it cannot edit", () => {
    const comps = [
      { type: "HEADER", format: "TEXT", text: "Order {{1}}", example: { header_text: ["A-1"] } },
      { type: "BODY", text: "Hi {{1}}", example: { body_text: [["Ava"]] } },
      { type: "FOOTER", text: "Bye" },
      { type: "BUTTONS", buttons: [{ type: "URL", text: "Go", url: "https://x.com/{{1}}", example: ["https://x.com/9"] }, { type: "QUICK_REPLY", text: "Ok" }] },
    ];
    const form = inputFromComponents(comps);
    expect(form).toMatchObject({ header: "text", headerText: "Order {{1}}", headerExample: "A-1", body: "Hi {{1}}", examples: { "1": "Ava" }, footer: "Bye" });
    expect(form.buttons).toHaveLength(2);
    expect(buildRichComponents(form, null).ok).toBe(true);
    expect(richEditable(comps, "UTILITY")).toBe(true);
    expect(richEditable(comps, "AUTHENTICATION")).toBe(false);
    expect(richEditable([...comps, { type: "CAROUSEL" }], "UTILITY")).toBe(false);
    expect(richEditable([{ type: "BODY", text: "x" }, { type: "BUTTONS", buttons: [{ type: "COPY_CODE" }] }], "UTILITY")).toBe(false);
  });

  it("makes a wire form safe", () => {
    const f = cleanRichInput({ header: "bogus", body: 5, buttons: [null, { type: "url", text: "a" }], examples: { a: 1 } });
    expect(f.header).toBe("none");
    expect(f.body).toBe("");
    expect(f.buttons[0].type).toBe("quick_reply");
    expect(f.buttons[1]).toMatchObject({ type: "url", text: "a" });
    expect(f.examples).toEqual({ a: "" });
  });
});

describe("webhook template events", () => {
  const payload = (field: string, value: Record<string, unknown>) => ({ object: "whatsapp_business_account", entry: [{ id: "WABA1", changes: [{ field, value }] }] });

  it("reads status, quality and category changes (no phone number needed)", () => {
    const status = parseWaPayload(payload("message_template_status_update", { event: "REJECTED", message_template_id: 123, message_template_name: "promo", message_template_language: "ar", reason: "INVALID_FORMAT" }));
    expect(status).toEqual([{ kind: "template", wabaId: "WABA1", field: "status", templateId: "123", name: "promo", language: "ar", value: "REJECTED", previous: null, reason: "INVALID_FORMAT" }]);
    const ok = parseWaPayload(payload("message_template_status_update", { event: "APPROVED", message_template_id: "1", message_template_name: "a", message_template_language: "en-US", reason: "NONE" }));
    expect(ok[0]).toMatchObject({ value: "APPROVED", reason: null });
    const q = parseWaPayload(payload("message_template_quality_update", { previous_quality_score: "GREEN", new_quality_score: "RED", message_template_id: 5, message_template_name: "a", message_template_language: "ar" }));
    expect(q[0]).toMatchObject({ field: "quality", value: "RED", previous: "GREEN" });
    const c = parseWaPayload(payload("template_category_update", { previous_category: "UTILITY", new_category: "MARKETING", message_template_id: 5, message_template_name: "a", message_template_language: "ar" }));
    expect(c[0]).toMatchObject({ field: "category", value: "MARKETING", previous: "UTILITY" });
    expect(parseWaPayload(payload("message_template_status_update", { event: "APPROVED" }))).toEqual([]);
  });

  it("keeps each event in the audit log and reads the newest per template", async () => {
    h.auditLog.create.mockResolvedValue({});
    const [ev] = parseWaPayload(payload("message_template_status_update", { event: "REJECTED", message_template_id: 1, message_template_name: "promo", message_template_language: "en-US", reason: "ABUSIVE_CONTENT" }));
    if (ev.kind !== "template") throw new Error("expected a template event");
    await recordTemplateEvent("T1", ev);
    expect(h.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ tenantId: "T1", actor: "SYSTEM", action: "whatsapp.template_status", metadata: expect.objectContaining({ name: "promo", value: "REJECTED", reason: "ABUSIVE_CONTENT" }) }) });

    h.auditLog.findMany.mockResolvedValue([
      { action: "whatsapp.template_status", metadata: { name: "promo", language: "en-US", value: "REJECTED", reason: "ABUSIVE_CONTENT" }, createdAt: new Date("2026-12-06T10:00:00Z") },
      { action: "whatsapp.template_status", metadata: { name: "promo", language: "en-US", value: "PENDING", reason: null }, createdAt: new Date("2026-12-05T10:00:00Z") },
      { action: "whatsapp.template_quality", metadata: { name: "promo", language: "en_US", value: "RED", previous: "GREEN" }, createdAt: new Date("2026-12-06T09:00:00Z") },
    ]);
    const news = await templateNews("T1", Date.parse("2026-12-06T12:00:00Z"));
    expect(news["promo|en_us"].status).toMatchObject({ value: "REJECTED", reason: "ABUSIVE_CONTENT" });
    expect(news["promo|en_us"].quality).toMatchObject({ value: "RED", previous: "GREEN" });
  });
});

const STORE = { id: "S1", tenantId: "T1", fbPageId: null, igUserId: null, waPhoneNumberId: "PN1", waBusinessId: "WABA1" };
type Call = { url: string; method: string; body: any; headers: Record<string, string> };
let calls: Call[];
let listed: unknown[];

function stubGraph(opts: { createError?: boolean } = {}) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      const raw = init?.body;
      calls.push({ url: u, method, body: typeof raw === "string" ? JSON.parse(raw) : raw, headers: (init?.headers ?? {}) as Record<string, string> });
      if (u.startsWith("https://media.gituas.com/")) return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
      if (u.includes("/uploads?")) return new Response(JSON.stringify({ id: "upload:SESSION" }), { status: 200 });
      if (u.includes("upload:SESSION")) return new Response(JSON.stringify({ h: "4::HANDLE" }), { status: 200 });
      if (method === "GET") return new Response(JSON.stringify({ data: listed }), { status: 200 });
      if (method === "POST" && u.endsWith("/message_templates")) {
        return opts.createError ? new Response(JSON.stringify({ error: { code: 80008, message: "too many" } }), { status: 429 }) : new Response(JSON.stringify({ id: "NEW1", status: "PENDING" }), { status: 200 });
      }
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }),
  );
}

beforeEach(() => {
  h.store.findFirst.mockResolvedValue(STORE);
  h.accountFor.mockResolvedValue({ accountId: "PN1", token: "TOK", platform: "WHATSAPP", tenantId: "T1" });
  h.auditLog.create.mockResolvedValue({});
  h.auditLog.count.mockResolvedValue(0);
  listed = [];
  stubGraph();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("createRichTemplate", () => {
  it("submits the components and the variable format to Meta, then writes the audit line", async () => {
    const r = await createRichTemplate({ tenantId: "T1", name: "Order Ready", language: "ar", category: "UTILITY", input: { ...base(), body: "Hi {{first_name}}", examples: { first_name: "Ava" }, footer: "Thanks" } });
    expect(r).toEqual({ ok: true, id: "NEW1", status: "PENDING" });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toContain("WABA1/message_templates");
    expect(post.body).toMatchObject({ name: "order_ready", language: "ar", category: "UTILITY", parameter_format: "NAMED" });
    expect(post.body.components.map((c: any) => c.type)).toEqual(["BODY", "FOOTER"]);
    expect(h.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "app.whatsapp_template_create", metadata: expect.objectContaining({ name: "order_ready", variables: 1 }) }) });
  });

  it("keeps positional templates without parameter_format", async () => {
    await createRichTemplate({ tenantId: "T1", name: "plain", language: "ar", category: "UTILITY", input: base() });
    expect(calls.find((c) => c.method === "POST")!.body.parameter_format).toBeUndefined();
  });

  it("stops at 100 an hour before asking Meta, and maps Meta's own refusal", async () => {
    h.auditLog.count.mockResolvedValueOnce(100);
    expect(await createRichTemplate({ tenantId: "T1", name: "a", language: "ar", category: "UTILITY", input: base() })).toEqual({ ok: false, reason: "hourly_limit" });
    expect(calls).toHaveLength(0);
    stubGraph({ createError: true });
    const r = await createRichTemplate({ tenantId: "T1", name: "a", language: "ar", category: "UTILITY", input: base() });
    expect(r).toMatchObject({ ok: false, reason: "hourly_limit" });
  });

  it("refuses bad names, languages, categories, a disconnected number and broken forms before any call", async () => {
    const ok = { tenantId: "T1", name: "a", language: "ar", category: "UTILITY", input: base() };
    expect(await createRichTemplate({ ...ok, name: "!!!" })).toMatchObject({ reason: "bad_name" });
    expect(await createRichTemplate({ ...ok, language: "xx" })).toMatchObject({ reason: "bad_language" });
    expect(await createRichTemplate({ ...ok, category: "AUTHENTICATION" })).toMatchObject({ reason: "bad_category" });
    expect(await createRichTemplate({ ...ok, input: base({ examples: {} }) })).toMatchObject({ reason: "example_missing" });
    h.store.findFirst.mockResolvedValueOnce(null);
    expect(await createRichTemplate(ok)).toMatchObject({ reason: "not_connected" });
    expect(calls).toHaveLength(0);
  });

  it("uploads the sample for a picture header and uses its handle", async () => {
    h.head.mockResolvedValue({ contentType: "image/png", size: 1000 });
    const url = "https://media.gituas.com/merchant/T1/wa-tpl-1.png";
    const r = await createRichTemplate({ tenantId: "T1", name: "pic", language: "ar", category: "MARKETING", input: base({ header: "IMAGE", headerMediaUrl: url }) });
    expect(r.ok).toBe(true);
    const post = calls.find((c) => c.method === "POST" && c.url.endsWith("/message_templates"))!;
    expect(post.body.components[0]).toEqual({ type: "HEADER", format: "IMAGE", example: { header_handle: ["4::HANDLE"] } });
    const bytesCall = calls.find((c) => c.url.includes("upload:SESSION"))!;
    expect(bytesCall.headers).toMatchObject({ Authorization: "OAuth TOK", file_offset: "0" });
  });

  it("refuses a sample that is not ours, the wrong type or too big", async () => {
    const mk = (u: string) => createRichTemplate({ tenantId: "T1", name: "pic", language: "ar", category: "MARKETING", input: base({ header: "IMAGE", headerMediaUrl: u }) });
    expect(await mk("https://evil.example/merchant/T1/a.png")).toMatchObject({ reason: "media_bad" });
    expect(await mk("https://media.gituas.com/merchant/OTHER/a.png")).toMatchObject({ reason: "media_bad" });
    h.head.mockResolvedValue({ contentType: "image/webp", size: 10 });
    expect(await mk("https://media.gituas.com/merchant/T1/a.webp")).toMatchObject({ reason: "media_bad" });
    h.head.mockResolvedValue({ contentType: "image/png", size: 6 * 1024 * 1024 });
    expect(await mk("https://media.gituas.com/merchant/T1/a.png")).toMatchObject({ reason: "media_bad" });
    expect(checkSample("VIDEO", "video/mp4", 1000)).toBe(true);
    expect(checkSample("DOCUMENT", "application/pdf", 1000)).toBe(true);
    expect(checkSample("DOCUMENT", "image/png", 1000)).toBe(false);
  });
});

const T = (over: Record<string, unknown>) => ({ id: "T1x", name: "promo", language: "ar", category: "UTILITY", status: "APPROVED", components: [{ type: "BODY", text: "Hi {{1}}", example: { body_text: [["Ava"]] } }], ...over });

describe("editRichTemplate", () => {
  it("replaces the components of an approved template once a day", async () => {
    listed = [T({})];
    expect(await editRichTemplate({ tenantId: "T1", templateId: "T1x", input: { ...base(), body: "Hello {{1}}", examples: { "1": "Ava" } } })).toEqual({ ok: true });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toMatch(/\/T1x$/);
    expect(post.body.components[0].text).toBe("Hello {{1}}");
    expect(post.body.category).toBeUndefined();
    expect(h.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "app.whatsapp_template_edit", metadata: expect.objectContaining({ templateId: "T1x" }) }) });
    h.auditLog.count.mockResolvedValueOnce(1);
    expect(await editRichTemplate({ tenantId: "T1", templateId: "T1x", input: base({ body: "Hi {{1}}", examples: { "1": "x" } }) })).toMatchObject({ reason: "edit_too_soon" });
  });

  it("allows a rejected template at any time and refuses pending ones, unknown ids and a changed variable format", async () => {
    listed = [T({ id: "R", status: "REJECTED" }), T({ id: "P", status: "PENDING" })];
    h.auditLog.count.mockResolvedValue(5);
    const input = { ...base(), body: "Hi {{1}}", examples: { "1": "x" } };
    expect(await editRichTemplate({ tenantId: "T1", templateId: "R", input })).toEqual({ ok: true });
    expect(await editRichTemplate({ tenantId: "T1", templateId: "P", input })).toMatchObject({ reason: "not_editable" });
    expect(await editRichTemplate({ tenantId: "T1", templateId: "nope", input })).toMatchObject({ reason: "not_found" });
    expect(await editRichTemplate({ tenantId: "T1", templateId: "R", input: { ...base(), body: "Hi {{name}}", examples: { name: "x" } } })).toMatchObject({ reason: "format_changed" });
  });
});

describe("deleteWaTemplate", () => {
  it("deletes one language by id and name, and refuses a disabled one", async () => {
    listed = [T({}), T({ id: "D", status: "DISABLED", name: "old" })];
    expect(await deleteWaTemplate({ tenantId: "T1", templateId: "T1x" })).toEqual({ ok: true, name: "promo" });
    const del = calls.find((c) => c.method === "DELETE")!;
    expect(del.url).toContain("WABA1/message_templates?name=promo&hsm_id=T1x");
    expect(h.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "app.whatsapp_template_delete" }) });
    expect(await deleteWaTemplate({ tenantId: "T1", templateId: "D" })).toMatchObject({ reason: "not_deletable" });
    expect(await deleteWaTemplate({ tenantId: "T1", templateId: "zz" })).toMatchObject({ reason: "not_found" });
  });
});

describe("words", () => {
  it("has the same keys in ckb, ar and en and a sentence for every refusal", () => {
    const keys = (o: object) => Object.keys(o).sort();
    expect(keys(waRichAr)).toEqual(keys(waRichCkb));
    expect(keys(waRichEn)).toEqual(keys(waRichCkb));
    for (const k of ["header", "sampleHint", "quality", "reasons"] as const) {
      expect(keys(waRichAr[k])).toEqual(keys(waRichCkb[k]));
      expect(keys(waRichEn[k])).toEqual(keys(waRichCkb[k]));
    }
    const shared = { notConnected: "NC", failed: (w: string) => `F:${w}` };
    expect(waRichError({ reason: "not_connected" }, waRichEn, shared)).toBe("NC");
    expect(waRichError({ reason: "failed", error: "boom" }, waRichEn, shared)).toBe("F:boom");
    expect(waRichError({ reason: "hourly_limit" }, waRichEn, shared)).toBe(waRichEn.reasons.hourly_limit);
  });
});
