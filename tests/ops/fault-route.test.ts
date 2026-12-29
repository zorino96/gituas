// The door a crashed page knocks on: open to strangers, so it takes very little and can cause very little.
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ reportFault: vi.fn() }));
vi.mock("@/lib/ops/fault", () => ({ reportFault: m.reportFault }));

import { areaOf, errorName } from "@/lib/ops/beacon";

const good = { where: "/app/assistant", name: "TypeError", server: false };
const load = async () => (await import("@/app/api/fault/route")).POST;
function request(body: unknown, headers: Record<string, string> = {}): Request {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Request("http://internal:3000/api/fault", { method: "POST", headers: { host: "gituas.com", origin: "https://gituas.com", "x-real-ip": "1.1.1.1", ...headers }, body: text });
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});

describe("/api/fault", () => {
  it("takes a same-origin beacon and answers 204", async () => {
    const res = await (await load())(request(good));
    expect(res.status).toBe(204);
    expect(m.reportFault).toHaveBeenCalledWith({ key: "browser /app/assistant TypeError", text: expect.stringContaining("/app/assistant") });
  });
  it("answers 204 and does nothing for a stranger's origin, a big or odd body, or no origin", async () => {
    const post = await load();
    const bad = [
      request(good, { origin: "https://evil.test" }),
      request(good, { origin: "" }),
      request(good, { "sec-fetch-site": "cross-site" }),
      request({ ...good, message: "hello" }),
      request({ where: "/app" }),
      request("not json"),
      request({ ...good, where: "x".repeat(500) }),
    ];
    for (const r of bad) expect((await post(r)).status).toBe(204);
    expect(m.reportFault).not.toHaveBeenCalled();
  });
  it("makes the key from its own words only", async () => {
    await (await load())(request({ where: "/ahmad/07701234567", name: "BuyNow http://evil.test", server: false }));
    expect(m.reportFault.mock.calls[0][0].key).toBe("browser /other Error");
  });
  it("lets one address knock three times an hour and causes at most five kinds", async () => {
    const post = await load();
    for (let i = 0; i < 10; i++) await post(request(good));
    expect(m.reportFault).toHaveBeenCalledTimes(3);
    const areas = ["/", "/login", "/signup", "/app", "/app/orders", "/app/publish", "/connect", "/join"];
    for (const [i, where] of areas.entries()) await post(request({ ...good, where }, { "x-real-ip": `2.2.2.${i}` }));
    expect(new Set(m.reportFault.mock.calls.map((c) => c[0].key)).size).toBe(5);
  });
  it("takes sixty beacons an hour in all, however many addresses send them", async () => {
    const post = await load();
    for (let i = 0; i < 70; i++) await post(request(good, { "x-real-ip": `3.3.${i}.1` }));
    expect(m.reportFault).toHaveBeenCalledTimes(60);
  });
});

describe("what the page sends", () => {
  it("has no ids, no query and no words of the error", () => {
    expect(areaOf("/app/assistant/cm5x9k2?draft=hello")).toBe("/app/assistant");
    expect(areaOf("/ku/guides/something")).toBe("/site");
    expect(areaOf("/app/abc123")).toBe("/app/other");
    expect(areaOf(areaOf("/app/abc123"))).toBe("/app/other");
    expect(errorName("ChunkLoadError")).toBe("ChunkLoadError");
    expect(errorName("Ahmad")).toBe("Error");
  });
});
