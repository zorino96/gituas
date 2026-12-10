import { describe, expect, it } from "vitest";

import { SubscribeBody, isPushServiceUrl } from "@/lib/push/subscriptions";

const keys = { p256dh: "x".repeat(20), auth: "y".repeat(20) };

describe("push subscribe endpoint allowlist", () => {
  it("accepts the browsers' push services", () => {
    for (const e of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
      "https://web.push.apple.com/abc",
    ]) {
      expect(isPushServiceUrl(e)).toBe(true);
      expect(SubscribeBody.safeParse({ endpoint: e, keys }).success).toBe(true);
    }
  });
  it("rejects other hosts, look-alikes, http, credentials and odd ports", () => {
    for (const e of [
      "https://internal.service/hook",
      "https://169.254.169.254/latest",
      "https://fcm.googleapis.com.evil.example/x",
      "https://evilpush.services.mozilla.com.evil.example/x",
      "https://user:pw@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "http://fcm.googleapis.com/x",
    ]) {
      expect(isPushServiceUrl(e)).toBe(false);
      expect(SubscribeBody.safeParse({ endpoint: e, keys }).success).toBe(false);
    }
  });
});
