import { beforeEach, describe, expect, it, vi } from "vitest";

// The card of set_auto_replies in a rules-only shop (Store.rulesOnly), and the automation screen's line for it.

const shop = vi.hoisted(() => ({ store: {} as Record<string, unknown> }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null, handlers: {}, signIn: vi.fn(), signOut: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/chat/tools/writes-common", async (original) => ({
  ...(await original<object>()),
  shopFor: async () => ({ productId: null, productName: null, shopName: "S", shopCount: 1, store: shop.store, conns: undefined }),
}));

import { repliesHint } from "@/app/app/automation/shared";
import { SHOP_WRITE_TOOLS } from "@/lib/chat/tools/writes-shop";
import type { ToolCtx } from "@/lib/chat/types";
import { en } from "@/lib/i18n/en";

const ctx: ToolCtx = { tenantId: "t1", userId: "u1", role: "OWNER", kind: "shop", lang: "en", threadId: "th1", attachments: [], review: true, deadline: Date.now() + 60_000 };
const cardText = async (args: object) => {
  const tool = SHOP_WRITE_TOOLS.find((t) => t.name === "set_auto_replies")!;
  return (await tool.card(ctx, tool.schema.parse(args))).lines.map((l) => l.value).join("\n");
};

beforeEach(() => {
  shop.store = { id: "s1", automationEnabled: true, commentRepliesOff: false, rulesOnly: true };
});

describe("set_auto_replies in a rules-only shop", () => {
  it("says that comments are not answered when the comments are stopped", async () => {
    expect(await cardText({ on: false, where: "comments" })).toContain(en.assistant.done.repliesRulesOnly);
    expect(en.assistant.done.repliesRulesOnly).toContain("Comments are not answered");
  });

  // There is no switch for one place only: asking for the message replies starts the comment answers too.
  it("says that comments and messages both start when the replies are switched on", async () => {
    for (const args of [{ on: true, where: "messages" }, { on: true, where: "comments" }, { on: true }]) {
      expect(await cardText(args), JSON.stringify(args)).toContain("On for comments and messages, not only your rules");
    }
  });

  it("keeps the messages-only line where comments stay unanswered", async () => {
    shop.store = { ...shop.store, commentRepliesOff: true };
    expect(await cardText({ on: true, where: "messages" })).toContain(en.automation.switchMessagesOnly);
  });
});

describe("the automation screen's line under the switch", () => {
  const settings = { automationEnabled: true, commentRepliesOff: false, rulesOnly: true };

  // A rule paused or deleted afterwards leaves such a shop silent: the screen says so.
  it("says that nothing is sent when only rules answer and none is on", () => {
    expect(repliesHint(en.automation, settings, true)).toContain("nothing is sent");
    expect(repliesHint(en.automation, settings, false)).toBe(en.automation.switchRulesOnly);
  });

  it("is as before for every other shop", () => {
    expect(repliesHint(en.automation, { ...settings, rulesOnly: false }, false)).toBe(en.automation.switchOn);
    expect(repliesHint(en.automation, { ...settings, rulesOnly: false, commentRepliesOff: true }, false)).toBe(en.automation.switchMessagesOnly);
    expect(repliesHint(en.automation, { ...settings, automationEnabled: false }, true)).toBe(en.automation.switchOff);
  });
});
