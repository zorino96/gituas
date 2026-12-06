import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({
  db: { oAuthCredential: { findFirst: vi.fn(async () => ({ expiresAt: null, tokenEncrypted: "enc" })) } },
}));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => "tok" }));
vi.mock("@/lib/publishers/tiktok-token", () => ({ refreshTikTokToken: async () => "tok" }));

import { publishToTikTok, getTikTokPostContext } from "@/lib/publishers/tiktok";

import { ckb } from "@/lib/i18n/ckb";
import { ar } from "@/lib/i18n/ar";
import { en } from "@/lib/i18n/en";
import { friendlyError } from "@/app/app/format";
import { TIKTOK_CODE_KEY, tiktokTagged } from "@/lib/publishers/tiktok-errors";

describe("TikTok errors", () => {
  for (const [name, dict] of [["ckb", ckb], ["ar", ar], ["en", en]] as const) {
    it(`every known code gives a plain sentence in ${name}`, () => {
      for (const code of Object.keys(TIKTOK_CODE_KEY)) {
        for (const raw of [tiktokTagged(code, 400), code]) {
          const out = friendlyError(raw, dict as never);
          expect(out).not.toMatch(/[{}]|developers\.tiktok|\[tiktok/);
          expect(out).not.toBe(code);
          expect(out.length).toBeGreaterThan(10);
        }
      }
    });
    it(`unknown code keeps the code in ${name}`, () => {
      expect(friendlyError(tiktokTagged("weird_new_code", 400), dict as never)).toContain("weird_new_code");
      expect(friendlyError(tiktokTagged(undefined, 502), dict as never)).toContain("502");
    });
  }
  it("english publisher text carries the sentence", () => {
    expect(tiktokTagged("rate_limit_exceeded")).toMatch(/Try again in a few minutes/);
  });
});

describe("TikTok publisher uses translated errors", () => {
  const creator = { privacy_level_options: ["SELF_ONLY"], comment_disabled: false, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600 };
  const opts = { privacyLevel: "SELF_ONLY", disableComment: false, disableDuet: false, disableStitch: false, brandOrganicToggle: false, brandContentToggle: false };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  beforeEach(() => vi.restoreAllMocks());

  it("init error gives the Sorani sentence", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      String(url).includes("creator_info")
        ? reply(200, { data: creator, error: { code: "ok" } })
        : reply(400, { error: { code: "unaudited_client_can_only_post_to_private_accounts" } }),
    );
    const r = await publishToTikTok("t1", { title: "hi", videoUrl: "https://media.gituas.com/a.mp4" }, opts);
    expect(r.ok).toBe(false);
    const out = friendlyError((r as { error: string }).error, ckb as never);
    expect(out).toBe(ckb.errors.tiktok.unaudited);
    expect(out).not.toMatch(/\[tiktok|\{/);
  });

  it("creator_info error is tagged, not raw JSON", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => reply(401, { error: { code: "access_token_invalid" } }));
    const r = await getTikTokPostContext("t1");
    const out = friendlyError((r as { error: string }).error, ckb as never);
    expect(out).toBe(ckb.errors.tiktok.reconnect);
  });
});
