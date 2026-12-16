import { beforeEach, describe, expect, it, vi } from "vitest";

// One workspace cannot use up the app's shared YouTube day: the upload is stopped before any byte is read.
vi.mock("@/lib/db", () => ({ db: { auditLog: { create: vi.fn(async () => ({})) } } }));
vi.mock("@/app/app/data", () => ({ loadAccountLists: vi.fn(async () => ({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] })) }));
vi.mock("@/lib/publishers/facebook", () => ({ publishToFacebookPage: vi.fn() }));
vi.mock("@/lib/publishers/instagram", () => ({ publishToInstagram: vi.fn() }));
vi.mock("@/lib/publishers/instagram-finish", () => ({ parkInstagramContainer: vi.fn() }));
vi.mock("@/lib/publishers/tiktok", () => ({ getTikTokPostContext: vi.fn(), publishPhotoToTikTok: vi.fn(), publishToTikTok: vi.fn() }));
vi.mock("@/lib/shop/state", () => ({ tagPublishedPost: vi.fn(async () => undefined) }));
const upload = vi.fn(async () => ({ ok: true, externalId: "v1", permalinkUrl: "https://youtu.be/v1" }));
vi.mock("@/lib/publishers/youtube", () => ({ publishToYouTube: () => upload() }));
const daily = vi.fn(async () => 1);
vi.mock("@/lib/ai/slots", () => ({ takeDaily: () => daily() }));

import { ar } from "@/lib/i18n/ar";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";
import { publishForWorkspace, YT_UPLOADS_PER_DAY } from "@/lib/merchant/publish-core";
import { classifyFailure } from "@/lib/publishers/failure";

const post = () =>
  publishForWorkspace(
    { id: "t1", role: "OWNER" as never },
    {
      caption: "text",
      targets: ["YT"],
      media: { url: "https://media.gituas.com/merchant/t1/a.mp4", pathname: "merchant/t1/a.mp4", type: "VIDEO" },
      youtube: { title: "T", description: "text", privacy: "private", madeForKids: false },
    },
    en,
  );

describe("YouTube uploads of a workspace in a day", () => {
  beforeEach(() => void upload.mockClear());
  it("uploads inside the limit", async () => {
    expect(await post()).toMatchObject([{ target: "YT", ok: true }]);
  });
  it("stops past the limit with a plain sentence, and uploads nothing", async () => {
    daily.mockResolvedValueOnce(0);
    expect(await post()).toMatchObject([{ target: "YT", ok: false, error: en.actions.publish.ytDayLimit(YT_UPLOADS_PER_DAY) }]);
    expect(upload).not.toHaveBeenCalled();
  });
  it("is known as a limit in every language, so it is not tried again by itself", () => {
    for (const d of [en, ar, ckb]) expect(classifyFailure(d.actions.publish.ytDayLimit(30))).toBe("limit");
  });
  it("a count that cannot be read never stops a post", async () => {
    daily.mockRejectedValueOnce(new Error("db"));
    expect(await post()).toMatchObject([{ target: "YT", ok: true }]);
  });
});
