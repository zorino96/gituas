import { afterEach, describe, expect, it, vi } from "vitest";
import { createMessageQr, getBusinessProfile, messagingAnalytics, phoneHealth, pricingAnalytics, profileChange, setBlocked, updateBusinessProfile, uploadWaMedia } from "@/lib/whatsapp/more-api";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
afterEach(() => vi.unstubAllGlobals());

describe("uploadWaMedia", () => {
  it("posts multipart to /media with the type and returns the media id", async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ id: "MEDIA1" }));
    vi.stubGlobal("fetch", f);
    const r = await uploadWaMedia("PN1", "TOK", { bytes: new Uint8Array([1, 2, 3]), mime: "audio/mpeg", name: "voice.mp3" });
    expect(r).toEqual({ ok: true, id: "MEDIA1" });
    const [url, init] = f.mock.calls[0];
    expect(url).toMatch(/\/PN1\/media$/);
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer TOK");
    const form = init?.body as FormData;
    expect(form.get("messaging_product")).toBe("whatsapp");
    expect(form.get("type")).toBe("audio/mpeg");
    expect((form.get("file") as File).name).toBe("voice.mp3");
  });
  it("returns Meta's refusal as text", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: { code: 131053, message: "Media upload error" } }, 400)));
    const r = await uploadWaMedia("PN1", "TOK", { bytes: new Uint8Array([1]), mime: "audio/mpeg", name: "v.mp3" });
    expect(r).toMatchObject({ ok: false });
    expect((r as { error: string }).error).toContain("131053");
  });
});

describe("phoneHealth", () => {
  it("reads quality, tier, name status, status and throughput", async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ display_phone_number: "+964 770", verified_name: "Shop", quality_rating: "YELLOW", whatsapp_business_manager_messaging_limit: "TIER_2K", name_status: "APPROVED", status: "CONNECTED", throughput: { level: "STANDARD" } }));
    vi.stubGlobal("fetch", f);
    const r = await phoneHealth("PN1", "TOK");
    expect(String(f.mock.calls[0][0])).toContain("fields=display_phone_number,verified_name,quality_rating,whatsapp_business_manager_messaging_limit");
    expect(r).toMatchObject({ ok: true, health: { quality: "YELLOW", tier: "TIER_2K", nameStatus: "APPROVED", status: "CONNECTED", throughput: "STANDARD" } });
  });
});

describe("business profile", () => {
  it("reads the profile out of the data array", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ data: [{ about: "Hi", websites: ["https://a.com"], vertical: "RETAIL", email: "a@b.co" }] })));
    expect(await getBusinessProfile("PN1", "TOK")).toMatchObject({ ok: true, profile: { about: "Hi", websites: ["https://a.com"], vertical: "RETAIL", email: "a@b.co", address: "" } });
  });
  it("a coexistence number's refusal comes back as an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: { code: 100, message: "Unsupported get request" } }, 400)));
    expect(await getBusinessProfile("PN1", "TOK")).toMatchObject({ ok: false });
  });
  it("profileChange enforces WhatsApp's limits and refuses an empty change", () => {
    expect(profileChange({ about: "Fresh coffee", websites: ["https://a.com"], vertical: "retail" })).toEqual({ ok: true, body: { about: "Fresh coffee", websites: ["https://a.com"], vertical: "RETAIL" } });
    expect(profileChange({ about: "" })).toEqual({ ok: false, reason: "about" });
    expect(profileChange({ about: "a".repeat(140) })).toEqual({ ok: false, reason: "about" });
    expect(profileChange({ description: "d".repeat(513) })).toEqual({ ok: false, reason: "description" });
    expect(profileChange({ address: "d".repeat(257) })).toEqual({ ok: false, reason: "address" });
    expect(profileChange({ email: "not-an-email" })).toEqual({ ok: false, reason: "email" });
    expect(profileChange({ email: "" })).toEqual({ ok: true, body: { email: "" } });
    expect(profileChange({ websites: ["https://a.com", "https://b.com", "https://c.com"] })).toEqual({ ok: false, reason: "websites" });
    expect(profileChange({ websites: ["ftp://a.com"] })).toEqual({ ok: false, reason: "websites" });
    expect(profileChange({ vertical: "SPACESHIPS" })).toEqual({ ok: false, reason: "vertical" });
    expect(profileChange({})).toEqual({ ok: false, reason: "nothing" });
  });
  it("posts the change with messaging_product", async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ success: true }));
    vi.stubGlobal("fetch", f);
    expect(await updateBusinessProfile("PN1", "TOK", { about: "Hi" })).toEqual({ ok: true });
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({ messaging_product: "whatsapp", about: "Hi" });
    expect(String(f.mock.calls[0][0])).toMatch(/PN1\/whatsapp_business_profile$/);
  });
});

describe("message QR codes", () => {
  it("creates a code and returns the link and the picture", async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ code: "ABC123", prefilled_message: "Hello", deep_link_url: "https://wa.me/message/ABC123", qr_image_url: "https://qr/x.png" }));
    vi.stubGlobal("fetch", f);
    expect(await createMessageQr("PN1", "TOK", "Hello", "PNG")).toEqual({ ok: true, code: "ABC123", link: "https://wa.me/message/ABC123", imageUrl: "https://qr/x.png" });
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({ prefilled_message: "Hello", generate_qr_image: "PNG" });
    expect(String(f.mock.calls[0][0])).toMatch(/PN1\/message_qrdls$/);
  });
});

describe("setBlocked", () => {
  it("blocks by phone with POST and unblocks with DELETE", async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ messaging_product: "whatsapp", block_users: { added_users: [{ input: "9647701112222", wa_id: "9647701112222" }] } }));
    vi.stubGlobal("fetch", f);
    expect(await setBlocked("PN1", "TOK", { phone: "9647701112222" }, true)).toEqual({ ok: true });
    expect(f.mock.calls[0][1]?.method).toBe("POST");
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({ messaging_product: "whatsapp", block_users: [{ user: "9647701112222" }] });
    await setBlocked("PN1", "TOK", { userId: "IQ.abc123" }, false);
    expect(f.mock.calls[1][1]?.method).toBe("DELETE");
    expect(JSON.parse(String(f.mock.calls[1][1]?.body)).block_users).toEqual([{ user_id: "IQ.abc123" }]);
  });
  it("a per-user failure (outside 24 hours) is an error even when the call returned 200", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ messaging_product: "whatsapp", block_users: { failed_users: [{ input: "x", errors: [{ code: 131047, message: "Re-engagement required" }] }] } })));
    const r = await setBlocked("PN1", "TOK", { phone: "x" }, true);
    expect(r).toMatchObject({ ok: false });
    expect((r as { error: string }).error).toContain("131047");
  });
});

describe("analytics", () => {
  it("reads messages sent and delivered per day", async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ analytics: { data_points: [{ start: 100, end: 200, sent: 5, delivered: 4 }] }, id: "W" }));
    vi.stubGlobal("fetch", f);
    expect(await messagingAnalytics("W", "TOK", 100, 200)).toEqual({ ok: true, points: [{ start: 100, end: 200, sent: 5, delivered: 4 }] });
    expect(decodeURIComponent(String(f.mock.calls[0][0]))).toContain("fields=analytics.start(100).end(200).granularity(DAY)");
  });
  it("reads billed volume and cost per category", async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ pricing_analytics: { data: [{ data_points: [{ start: 1, end: 2, country: "IQ", pricing_type: "REGULAR", pricing_category: "UTILITY", volume: 3, cost: 0.1 }] }] } }));
    vi.stubGlobal("fetch", f);
    expect(await pricingAnalytics("W", "TOK", 1, 2)).toEqual({ ok: true, points: [{ start: 1, end: 2, country: "IQ", pricingType: "REGULAR", pricingCategory: "UTILITY", volume: 3, cost: 0.1 }] });
    expect(decodeURIComponent(String(f.mock.calls[0][0]))).toContain("pricing_analytics.start(1).end(2).granularity(DAILY)");
  });
});
