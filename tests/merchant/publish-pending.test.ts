import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.fn(async (_a: unknown) => ({}));
vi.mock("@/lib/db", () => ({ db: { auditLog: { create: (a: unknown) => create(a) } } }));
vi.mock("@/app/app/data", () => ({ loadAccountLists: vi.fn(async () => ({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] })) }));
vi.mock("@/lib/publishers/facebook", () => ({ publishToFacebookPage: vi.fn() }));
vi.mock("@/lib/merchant/ig-fit", () => ({ igFeedUrl: async (f: { url: string }) => f.url }));
vi.mock("@/lib/publishers/youtube", () => ({ publishToYouTube: vi.fn() }));
vi.mock("@/lib/publishers/tiktok", () => ({ getTikTokPostContext: vi.fn(), publishPhotoToTikTok: vi.fn(), publishToTikTok: vi.fn() }));
vi.mock("@/lib/shop/state", () => ({ tagPublishedPost: vi.fn() }));
const igPublish = vi.fn();
vi.mock("@/lib/publishers/instagram", () => ({ publishToInstagram: (...a: unknown[]) => igPublish(...a) }));
const park = vi.fn();
vi.mock("@/lib/publishers/instagram-finish", () => ({ parkInstagramContainer: (...a: unknown[]) => park(...a) }));

import { publishForWorkspace } from "@/lib/merchant/publish-core";

const ws = { id: "t1", kind: "MERCHANT" as const, role: "OWNER" as never };
const input = { caption: "hi", targets: ["IG" as const], media: { url: "https://media.gituas.com/merchant/t1/a.mp4", pathname: "merchant/t1/a.mp4", type: "VIDEO" as const } };
const actions = () => create.mock.calls.map((c) => (c[0] as { data: { action: string } }).data.action);

describe("publishForWorkspace with an Instagram video still processing", () => {
  beforeEach(() => {
    create.mockClear();
    igPublish.mockReset();
    park.mockReset();
  });

  it("audits app.publish_pending, not app.publish_failed, and keeps the returned shape", async () => {
    igPublish.mockResolvedValue({ ok: false, error: "x", pending: { accountId: "a", containerId: "c" } });
    park.mockResolvedValue(true);
    const r = await publishForWorkspace(ws, input);
    expect(r).toMatchObject([{ target: "IG", ok: false, pending: true }]);
    expect(actions()).toEqual(["app.publish_pending"]);
  });

  it("still audits a real failure as app.publish_failed", async () => {
    igPublish.mockResolvedValue({ ok: false, error: "boom" });
    const r = await publishForWorkspace(ws, input);
    expect(r).toMatchObject([{ target: "IG", ok: false, error: "boom" }]);
    expect(actions()).toEqual(["app.publish_failed"]);
  });
});
