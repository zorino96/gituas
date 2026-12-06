import { describe, expect, it, vi } from "vitest";

// "Coming soon" in the in-app chat: the system prompt carries the rule, and get_coming_soon answers in the person's language.

const db = vi.hoisted(() => ({ oAuthCredential: { findMany: vi.fn() } }));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/app/app/assistant/run-shop-tool", () => ({ cleanAttachments: vi.fn(), resolveShop: vi.fn(), runShopToolNamed: vi.fn() }));
vi.mock("@/app/app/data", () => ({ loadConnections: vi.fn() }));

import { systemPrompt } from "@/lib/chat/system";
import { get_coming_soon, SOON_READ_TOOLS } from "@/lib/chat/tools/reads-soon";
import type { ToolCtx } from "@/lib/chat/types";
import type { Lang } from "@/lib/i18n/lang";

const prompt = () =>
  systemPrompt({
    lang: "en",
    uiNames: { today: "Today", settings: "Settings" },
    state: { shops: [{ name: "Shop", plan: "FREE" }] },
    features: { max: false, video: false, pictures: false },
    attachments: [],
    buttons: { confirm: "Confirm", cancel: "Cancel" },
    nowBaghdad: "2026-12-04 10:00",
  });
const ctx = (lang: Lang): ToolCtx => ({ tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang, threadId: "th", attachments: [], review: true, deadline: Date.now() + 5000 });

describe("the chat's coming-soon rule", () => {
  it("is not in the system prompt: the wording lives in get_coming_soon, which says what to tell the person", async () => {
    vi.stubEnv("INSIGHTS_FOR_ALL", "");
    expect(prompt()).not.toMatch(/COMING SOON|Never answer "not supported"/);
    expect(get_coming_soon.description).toMatch(/never say it is not supported|Never say it is not supported|not available yet/i);
    db.oAuthCredential.findMany.mockResolvedValue([]);
    const r = await get_coming_soon.run(ctx("en"), {} as never);
    expect((r.data as { note: string }).note).toMatch(/coming soon/i);
    expect((r.data as { note: string }).note).toMatch(/Never say it is not supported|not supported/);
    vi.unstubAllEnvs();
  });

  it("is a free read tool for shops that needs only the right to read", () => {
    expect(SOON_READ_TOOLS.map((t) => t.name)).toEqual(["get_coming_soon"]);
    expect(get_coming_soon.risk).toBe("read");
    expect(get_coming_soon.permission).toBe("read");
    expect(get_coming_soon.kinds).toEqual(["shop"]);
    expect(get_coming_soon.description).toMatch(/coming soon/i);
  });

  it("answers in each language, with the entries as data and a card for the person", async () => {
    db.oAuthCredential.findMany.mockResolvedValue([]);
    const seen: string[] = [];
    for (const lang of ["ckb", "ar", "en"] as const) {
      const r = await get_coming_soon.run(ctx(lang), {} as never);
      const data = r.data as { count: number; coming_soon: { id: string; message: string }[] };
      expect(data.count).toBeGreaterThanOrEqual(5);
      expect(data.coming_soon[0].id).toBe("facebook_insights");
      seen.push(data.coming_soon[0].message);
      expect(r.view?.[0]).toMatchObject({ kind: "list" });
      expect(get_coming_soon.label(lang).length).toBeGreaterThan(5);
    }
    expect(new Set(seen).size).toBe(3);
  });

  it("drops an entry the workspace no longer needs: a Page with read_insights ends the Facebook one", async () => {
    db.oAuthCredential.findMany.mockResolvedValue([{ scopes: ["read_insights"] }]);
    const r = await get_coming_soon.run(ctx("en"), {} as never);
    expect((r.data as { coming_soon: { id: string }[] }).coming_soon.map((e) => e.id)).not.toContain("facebook_insights");
  });
});
