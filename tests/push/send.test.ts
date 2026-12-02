import { describe, expect, it, vi } from "vitest";

import { iosNeedsInstall, urlBase64ToBytes } from "@/lib/push/client";
import { sendPush, MAX_FAILS, type PushDeps, type StoredSub } from "@/lib/push/send";
import { pushConfig, publicPushInfo } from "@/lib/push/vapid";

const CFG = { publicKey: "pub", privateKey: "priv", subject: "mailto:a@b.c" };
const sub = (id: string): StoredSub => ({ id, endpoint: `https://push.example/${id}`, p256dh: "k", auth: "a" });

function deps(over: Partial<PushDeps> = {}): PushDeps & { log: { removed: string[]; ok: string[]; failed: string[] } } {
  const log = { removed: [] as string[], ok: [] as string[], failed: [] as string[] };
  return {
    config: () => CFG,
    list: async () => [sub("a")],
    deliver: async () => 201,
    remove: async (id) => void log.removed.push(id),
    ok: async (id) => void log.ok.push(id),
    fail: async (id) => void log.failed.push(id),
    ...over,
    log,
  };
}

describe("vapid config", () => {
  it("is off without both keys", () => {
    expect(pushConfig({})).toBeNull();
    expect(pushConfig({ VAPID_PUBLIC_KEY: "x" })).toBeNull();
    expect(publicPushInfo({ VAPID_PRIVATE_KEY: "y" })).toEqual({ enabled: false, publicKey: "" });
  });
  it("never exposes the private key", () => {
    const info = publicPushInfo({ VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "secret" });
    expect(info).toEqual({ enabled: true, publicKey: "pub" });
    expect(JSON.stringify(info)).not.toContain("secret");
  });
  it("falls back to the site when the subject is not mailto or https", () => {
    expect(pushConfig({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b", VAPID_SUBJECT: "nonsense" })?.subject).toBe("https://gituas.com");
    expect(pushConfig({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b", VAPID_SUBJECT: "mailto:x@y.z" })?.subject).toBe("mailto:x@y.z");
  });
});

describe("sendPush", () => {
  it("sends nothing and touches nothing when push is off", async () => {
    const d = deps({ config: () => null });
    const list = vi.spyOn(d, "list");
    expect(await sendPush("u", { title: "t", body: "b", url: "/app/assistant/1" }, {}, d)).toBe(0);
    expect(list).not.toHaveBeenCalled();
  });
  it("delivers the payload to every browser and records success", async () => {
    const bodies: string[] = [];
    const d = deps({ list: async () => [sub("a"), sub("b")], deliver: async (_c, _s, body) => (bodies.push(body), 201) });
    expect(await sendPush("u", { title: "T", body: "B", url: "/app/assistant/1", tag: "1" }, {}, d)).toBe(2);
    expect(JSON.parse(bodies[0])).toEqual({ title: "T", body: "B", url: "/app/assistant/1", tag: "1" });
    expect(d.log.ok).toEqual(["a", "b"]);
  });
  it("deletes a row the push service reports gone (404 and 410)", async () => {
    for (const code of [404, 410]) {
      const d = deps({ deliver: async () => Promise.reject(Object.assign(new Error("gone"), { statusCode: code })) });
      expect(await sendPush("u", { title: "t", body: "b", url: "/app" }, {}, d)).toBe(0);
      expect(d.log.removed).toEqual(["a"]);
      expect(d.log.failed).toEqual([]);
    }
  });
  it("counts other failures instead of deleting, and never throws", async () => {
    const d = deps({ deliver: async () => Promise.reject(Object.assign(new Error("x"), { statusCode: 500 })) });
    await expect(sendPush("u", { title: "t", body: "b", url: "/app" }, {}, d)).resolves.toBe(0);
    expect(d.log.failed).toEqual(["a"]);
    expect(d.log.removed).toEqual([]);
    const broken = deps({ list: async () => Promise.reject(new Error("db down")) });
    await expect(sendPush("u", { title: "t", body: "b", url: "/app" }, {}, broken)).resolves.toBe(0);
    expect(MAX_FAILS).toBeGreaterThan(1);
  });
  it("passes the workspace filter on", async () => {
    const seen: Array<[string, string | undefined]> = [];
    const d = deps({ list: async (u, t) => (seen.push([u, t]), []) });
    await sendPush("u1", { title: "t", body: "b", url: "/app" }, { tenantId: "t1" }, d);
    expect(seen).toEqual([["u1", "t1"]]);
  });
});

describe("browser helpers", () => {
  it("decodes a url-safe base64 key", () => {
    expect(Array.from(urlBase64ToBytes("AQID"))).toEqual([1, 2, 3]);
    expect(Array.from(urlBase64ToBytes("-_8"))).toEqual([251, 255]);
  });
  it("asks iPhone users to install the app first", () => {
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)";
    expect(iosNeedsInstall(iphone, 5, false)).toBe(true);
    expect(iosNeedsInstall(iphone, 5, true)).toBe(false);
    expect(iosNeedsInstall("Mozilla/5.0 (Linux; Android 14)", 5, false)).toBe(false);
    expect(iosNeedsInstall("Mozilla/5.0 (Macintosh; Intel Mac OS X)", 5, false)).toBe(true);
    expect(iosNeedsInstall("Mozilla/5.0 (Macintosh; Intel Mac OS X)", 0, false)).toBe(false);
  });
});
