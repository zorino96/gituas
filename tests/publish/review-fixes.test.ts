import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// What the review of the posting repairs added: the right advice for Telegram, no address or token in a reason, a free shop's own
// upload limit on the screen, and no second post on the platform that already has it.

const h = vi.hoisted(() => ({ draft: null as unknown, max: 40 * 1024 * 1024 }));

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement("a", { href }, children as never) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));
vi.mock("@/lib/db", () => ({
  db: {
    product: { findMany: async () => [] },
    store: { findFirst: async () => ({ autoDraft: h.draft }), findMany: async () => [] },
  },
}));
vi.mock("@/lib/upload-rules", () => ({ uploadRuleFor: async () => ({ types: [], max: h.max }) }));
vi.mock("@/lib/i18n", async () => {
  const { en } = await import("@/lib/i18n/en");
  return { dict: () => en, getLang: async () => "en" };
});
vi.mock("@/lib/workspace/outside", () => ({ isOutsideShop: async () => false }));
vi.mock("@/lib/telegram/flag", () => ({ telegramEnabledFor: () => false }));
vi.mock("@/lib/telegram/channels", () => ({ listChannels: async () => [] }));
vi.mock("@/app/app/data", () => {
  const none = { connected: false };
  return {
    requireWorkspace: async () => ({ id: "t1", role: "OWNER" }),
    loadAccountLists: async () => ({ META_FACEBOOK: [], META_INSTAGRAM: [], TIKTOK: [], YOUTUBE: [] }),
    loadConnections: async () => ({ META_FACEBOOK: none, META_INSTAGRAM: none, TIKTOK: none, YOUTUBE: none }),
  };
});
vi.mock("@/app/app/publish/schedule-actions", () => ({ cancelScheduledAction: async () => undefined, dismissScheduledAction: async () => undefined, listScheduled: async () => [], schedulePublishAction: async () => undefined }));
vi.mock("@/lib/upload-client", () => ({ upload: async () => ({ url: "", pathname: "" }) }));
vi.mock("@/app/app/actions", () => ({ publishAction: async () => undefined, suggestCaptionAction: async () => undefined, tiktokContextAction: async () => undefined, tiktokStatusAction: async () => undefined }));
vi.mock("@/app/app/publish/hashtags-action", () => ({ postAdviceAction: async () => undefined, suggestHashtagsAction: async () => undefined }));
vi.mock("@/app/app/publish/ai-image-action", () => ({ generateAiImageAction: async () => undefined }));
vi.mock("@/app/app/video/actions", () => ({ createVideoAction: async () => undefined, removeRefAction: async () => undefined, videoJobStatusAction: async () => null }));

import PublishPage from "@/app/app/publish/page";
import { PublishClient } from "@/app/app/publish/publish-client";
import { LangProvider } from "@/lib/i18n/client";
import { ckb } from "@/lib/i18n/ckb";
import { en } from "@/lib/i18n/en";
import type { Lang } from "@/lib/i18n/lang";
import { POSTS_WORDS } from "@/lib/i18n/posts-fix-words";
import { failureReason } from "@/lib/merchant/post-reason";

type Props = { initial?: { targets?: string[] }; freeMaxMb?: number };
async function pageProps(search: Record<string, string>): Promise<Props> {
  const tree = (await PublishPage({ searchParams: Promise.resolve(search) })) as { props: { children: unknown } };
  const find = (n: unknown): Props | null => {
    if (Array.isArray(n)) return n.map(find).find(Boolean) ?? null;
    const el = n as { type?: unknown; props?: { children?: unknown } } | null;
    if (!el?.props) return null;
    return el.type === PublishClient ? (el.props as Props) : find(el.props.children);
  };
  return find(tree)!;
}

describe("a reason for a failed post", () => {
  it("sends a Telegram failure to the channel's admin settings, not to a permissions screen", () => {
    for (const raw of ["Telegram 403: not admin", "Telegram 400: chat not found", "Telegram 401: no bot connected"])
      expect(failureReason("TG", raw, "en")).toBe(POSTS_WORDS.en.tgBot);
    expect(failureReason("TG", "Telegram 0: could not read the shop", "en")).toBe(POSTS_WORDS.en.busy("Telegram"));
  });

  it("never carries an address or a token from an error thrown on the way", () => {
    for (const raw of ["request to https://graph.facebook.com/v1/me?access_token=EAABx failed", "fetch failed", "Unexpected token < in JSON at position 0"])
      expect(failureReason("FB", raw, "en")).toBe(POSTS_WORDS.en.maybe("Facebook"));
  });

  it("keeps the day's YouTube stop in Sorani, whose number is in Arabic-Indic digits", () => {
    expect(failureReason("YT", ckb.actions.publish.ytDayLimit(30), "ckb")).toBe(ckb.actions.publish.ytDayLimit(30));
  });
});

describe("the Publish page", () => {
  beforeEach(() => {
    h.max = 40 * 1024 * 1024;
    h.draft = { caption: "Hi", productId: "p", media: { url: "u", pathname: "merchant/t1/a.jpg", type: "IMAGE" } };
  });

  it("ticks only the platform the automatic post missed", async () => {
    h.draft = { ...(h.draft as object), failed: [{ target: "IG", error: "x" }] };
    expect((await pageProps({ auto: "1" })).initial?.targets).toEqual(["IG"]);
    // A link that names its platform still decides.
    expect((await pageProps({ auto: "1", to: "TT" })).initial?.targets).toEqual(["TT"]);
  });

  it("leaves a post that went out everywhere as it was", async () => {
    expect((await pageProps({ auto: "1" })).initial?.targets).toBeUndefined();
  });

  it("gives a free workspace its own limit, and a paid one nothing new", async () => {
    expect((await pageProps({})).freeMaxMb).toBe(40);
    h.max = 1024 * 1024 * 1024;
    expect((await pageProps({})).freeMaxMb).toBeUndefined();
  });

  it.each([["en", "up to 40 MB"], ["ckb", "تا ٤٠ MB"], ["ar", "حتى ٤٠ MB"]] as [Lang, string][])("names that limit under the picker (%s)", (lang, words) => {
    const props = { workspaceId: "w1", products: [], scheduled: [], accounts: { FB: "P", IG: null, TT: null, YT: null, TG: null }, accountLists: { FB: [], IG: [], TT: [], YT: [], TG: [] } };
    const draw = (extra: object) => renderToStaticMarkup(createElement(LangProvider, { lang, children: createElement(PublishClient, { ...props, ...extra } as never) } as never));
    expect(draw({ freeMaxMb: 40 })).toContain(words);
    if (lang === "en") expect(draw({})).toContain(en.publish.dropHint);
  });
});
