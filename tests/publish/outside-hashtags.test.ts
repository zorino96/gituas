// The hashtag suggestion on Publish: Iraqi city hashtags only for shops in Iraq.
import { beforeEach, describe, expect, it, vi } from "vitest";

const region = vi.hoisted(() => ({ value: "outside" as string | null }));
vi.mock("@/lib/db", () => ({ db: { tenant: { findUnique: async () => ({ region: region.value }) }, product: { findFirst: async () => null } } }));
vi.mock("@/app/app/data", () => ({ currentWorkspace: async () => ({ id: "t1", kind: "MERCHANT", role: "OWNER" }) }));
vi.mock("@/lib/i18n", async (orig) => ({ ...(await orig<object>()), getLang: async () => "en" }));
vi.mock("@/lib/ai/for-store", () => ({ aiForTenant: async () => null }));
vi.mock("@/lib/orders/audience", () => ({ loadAutopilotSignals: async () => ({ cities: ["erbil"] }), ordersByPost: async () => new Map() }));
vi.mock("@/lib/publishers/instagram-audience", () => ({ fetchIgPosts: async () => [] }));
vi.mock("@/lib/orders/post-advice", () => ({ adviseForPost: async () => null }));

import { suggestHashtagsAction } from "@/app/app/publish/hashtags-action";
import { CITY_TAGS } from "@/lib/merchant/caption";

describe("suggestHashtagsAction", () => {
  beforeEach(() => {
    region.value = "outside";
  });

  it("gives a shop outside Iraq no Iraqi city hashtags", async () => {
    expect(await suggestHashtagsAction(null)).toEqual({ ok: true, tags: [] });
  });

  it.each([[null], ["iraq"]])("still gives them to a shop in Iraq (region %s)", async (value) => {
    region.value = value;
    const r = await suggestHashtagsAction(null);
    expect(r.ok && CITY_TAGS.every((t) => r.tags.includes(t))).toBe(true);
  });
});
