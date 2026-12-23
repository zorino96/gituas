import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// The Publish page with Telegram off must draw exactly what it drew before Telegram existed: the fixtures were taken from the untouched component.

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement("a", { href }, children as never) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/upload-client", () => ({ upload: async () => ({ url: "", pathname: "" }) }));
vi.mock("@/app/app/actions", () => ({ publishAction: async () => undefined, suggestCaptionAction: async () => undefined, tiktokContextAction: async () => undefined, tiktokStatusAction: async () => undefined }));
vi.mock("@/app/app/publish/schedule-actions", () => ({ cancelScheduledAction: async () => undefined, dismissScheduledAction: async () => undefined, listScheduled: async () => [], schedulePublishAction: async () => undefined }));
vi.mock("@/app/app/publish/hashtags-action", () => ({ postAdviceAction: async () => undefined, suggestHashtagsAction: async () => undefined }));
vi.mock("@/app/app/publish/ai-image-action", () => ({ generateAiImageAction: async () => undefined }));
vi.mock("@/app/app/video/actions", () => ({ createVideoAction: async () => undefined, removeRefAction: async () => undefined, videoJobStatusAction: async () => null }));

import { PublishClient } from "@/app/app/publish/publish-client";
import { LangProvider } from "@/lib/i18n/client";
import type { Lang } from "@/lib/i18n/lang";

const baseProps = {
  workspaceId: "w1",
  products: [{ id: "p1", name: "Shoes" }],
  scheduled: [],
  accounts: { FB: "My Page", IG: "my_ig", TT: null, YT: null, TG: null },
  accountLists: { FB: [{ id: "f1", name: "My Page", avatarUrl: null }], IG: [{ id: "i1", name: "my_ig", avatarUrl: null }], TT: [], YT: [], TG: [] },
};
const noAccounts = { ...baseProps, accounts: { FB: null, IG: null, TT: null, YT: null, TG: null } };

const draw = (lang: Lang, props: Record<string, unknown>) =>
  renderToStaticMarkup(createElement(LangProvider, { lang, children: createElement(PublishClient, props as never) } as never));

function fixture(name: string, html: string) {
  const path = join(__dirname, "fixtures", name);
  if (!existsSync(path)) {
    if (process.env.UPDATE_PUBLISH_FIXTURES !== "1") throw new Error(`missing fixture ${name}`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, html);
  }
  return readFileSync(path, "utf8");
}

describe("Publish page, a shop outside Iraq", () => {
  it.each([["en", "+ City hashtags"], ["ckb", "+ هاشتاگی شارەکان"], ["ar", "+ وسوم المدن"]] as const)("has no button for Iraqi city hashtags (%s)", (lang, label) => {
    expect(draw(lang, { ...baseProps, outside: true })).not.toContain(label);
    expect(draw(lang, baseProps)).toContain(label);
  });
});

describe("Publish page, Telegram off", () => {
  it.each([["en"], ["ckb"], ["ar"]] as const)("draws the same markup as before (%s, accounts connected)", (lang) => {
    const html = draw(lang, baseProps);
    expect(html).toBe(fixture(`publish-off-${lang}.html`, html));
  });

  it("draws the same markup as before with nothing connected", () => {
    const html = draw("en", noAccounts);
    expect(html).toBe(fixture("publish-off-none-en.html", html));
  });

  it("draws the same markup as before with a post to start from", () => {
    const initial = { caption: "Hello", media: { url: "https://x.example/a.jpg", pathname: "merchant/w1/a.jpg", type: "IMAGE" as const }, targets: ["FB" as const, "IG" as const] };
    const html = draw("en", { ...baseProps, initial });
    expect(html).toBe(fixture("publish-off-initial-en.html", html));
  });

  it("shows no Telegram row, option or word", () => {
    const html = draw("en", baseProps);
    expect(html).not.toContain("Telegram");
  });
});

import { defaultChannels, telegramComposerProblems, telegramPayload, telegramTextMax, toggleChannel, EMPTY_TG_FORM } from "@/app/app/publish/telegram-section";
import { telegramPublishWords } from "@/lib/i18n/telegram-publish";

const chans = [
  { id: "c1", name: "Shop channel", canPost: true },
  { id: "c2", name: "Offers", canPost: true },
  { id: "c3", name: "Old", canPost: false },
];
const withTg = { ...baseProps, accounts: { ...baseProps.accounts, TG: "Shop channel, Offers" }, telegramChannels: chans };

describe("Publish page, Telegram on", () => {
  it("draws the Telegram row beside the others, with the channel names and the picker once it is on", () => {
    const off = draw("en", withTg);
    expect(off).toContain("Telegram channel");
    expect(off).toContain("Shop channel, Offers");
    expect(off).not.toContain("Which channels?");
    const initial = { caption: "Hi", media: { url: "https://x.example/a.jpg", pathname: "merchant/w1/a.jpg", type: "IMAGE" as const }, targets: ["TG" as const] };
    const on = draw("en", { ...withTg, initial });
    expect(on).toContain("Which channels?");
    expect(on).toContain("Send without sound");
    expect(on).toContain("Protect content");
    expect(on).toContain("Pin the post");
    expect(on).toContain("Turn off the link preview");
    expect(on).toContain("Send the long text as a second message");
    expect(on).toContain("The bot is not an admin here");
    expect(on).toContain("Text up to 4096 characters");
  });

  it("says in words when there is no channel to post to, with a link to the Telegram page", () => {
    const html = draw("en", { ...baseProps, telegramChannels: [] });
    expect(html).toContain("No channel yet.");
    expect(html).toContain('href="/app/telegram"');
    const noAdmin = draw("en", { ...baseProps, telegramChannels: [{ id: "c3", name: "Old", canPost: false }] });
    expect(noAdmin).toContain("The bot is not an admin here");
  });

  it("answers in Sorani and Arabic", () => {
    expect(draw("ckb", withTg)).toContain(telegramPublishWords("ckb").name);
    expect(draw("ar", withTg)).toContain(telegramPublishWords("ar").name);
  });

  it("leaves every other row as it was (the Telegram row is added after them)", () => {
    const html = draw("en", withTg);
    const base = fixture("publish-off-en.html", "");
    const rows = (h: string) => h.match(/<div class="gm-target">[\s\S]*?<\/button><\/div>/g) ?? [];
    expect(rows(html).slice(0, rows(base).length - 1)).toEqual(rows(base).slice(0, -1));
  });
});

describe("Telegram composer rules", () => {
  const w = telegramPublishWords("en");
  const ok = { caption: "hello", count: 0, split: false, videoBytes: [] as number[] };

  it("accepts a short text and a text up to 4096", () => {
    expect(telegramComposerProblems(ok, w)).toEqual([]);
    expect(telegramComposerProblems({ ...ok, caption: "a".repeat(4096) }, w)).toEqual([]);
  });

  it("refuses over 4096 for a text, never cuts it", () => {
    expect(telegramComposerProblems({ ...ok, caption: "a".repeat(4097) }, w)).toEqual([w.problems.textLong(4097, 4096)]);
  });

  it("holds a caption under a file to 1024, unless the text goes as a second message", () => {
    const post = { ...ok, count: 1, caption: "a".repeat(1025) };
    expect(telegramComposerProblems(post, w)).toEqual([w.problems.captionLong(1025, 1024)]);
    expect(telegramComposerProblems({ ...post, split: true }, w)).toEqual([]);
    expect(telegramComposerProblems({ ...post, split: true, caption: "a".repeat(4097) }, w)).toEqual([w.problems.splitLong(4097, 4096)]);
    expect(telegramTextMax(1, false)).toBe(1024);
    expect(telegramTextMax(1, true)).toBe(4096);
    expect(telegramTextMax(0, false)).toBe(4096);
  });

  it("refuses a video over 50 MB and an album over 10 files", () => {
    expect(telegramComposerProblems({ ...ok, count: 1, videoBytes: [60 * 1024 * 1024] }, w)).toEqual([w.problems.videoBig(50, 60)]);
    expect(telegramComposerProblems({ ...ok, count: 1, videoBytes: [50 * 1024 * 1024] }, w)).toEqual([]);
    expect(telegramComposerProblems({ ...ok, count: 11 }, w)).toEqual([w.problems.albumMax(10, 11)]);
  });

  it("has the same refusals in all three languages", () => {
    for (const lang of ["en", "ckb", "ar"] as const) {
      const x = telegramPublishWords(lang);
      for (const text of [x.problems.textLong(5000, 4096), x.problems.captionLong(2000, 1024), x.problems.splitLong(5000, 4096), x.problems.videoBig(50, 80), x.problems.albumMax(10, 12)]) {
        expect(text.length).toBeGreaterThan(10);
      }
    }
  });

  it("picks channels: the first one the bot can post in, at most five", () => {
    expect(defaultChannels(chans)).toEqual(["c1"]);
    expect(defaultChannels([{ id: "x", name: "x", canPost: false }])).toEqual([]);
    let sel: string[] = [];
    for (const id of ["a", "b", "c", "d", "e", "f"]) sel = toggleChannel(sel, id);
    expect(sel).toEqual(["a", "b", "c", "d", "e"]);
    expect(toggleChannel(sel, "c")).toEqual(["a", "b", "d", "e"]);
  });

  it("sends the five switches, link preview only off when asked", () => {
    expect(telegramPayload(EMPTY_TG_FORM)).toEqual({ silent: false, protect: false, pin: false, linkPreview: true, splitCaption: false });
    expect(telegramPayload({ ...EMPTY_TG_FORM, noPreview: true, pin: true })).toMatchObject({ linkPreview: false, pin: true });
  });
});
