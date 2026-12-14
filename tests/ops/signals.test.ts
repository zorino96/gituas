import { describe, expect, it } from "vitest";

import { chatFaults, findings, reportOf, sharpRise, silentBots, tally, triedAgain, unfinishedConnects, webhooksSilent, type ChatLine } from "@/lib/ops/signals";

const line = (threadId: string, seq: number, content: string, at = seq): ChatLine => ({ threadId, seq, content, at, tenantId: `ws-${threadId}` });
const ERRORS = { aiStopped: ["The AI stopped."], turnCut: ["Say continue."] };
const faults = (users: ChatLine[], closings: ChatLine[], o: Partial<Parameters<typeof chatFaults>[2]> = {}) => chatFaults(users, closings, { from: 0, to: 100, errorTexts: ERRORS, ...o });

describe("chat faults", () => {
  it("finds the question that got no answer, also between two that did", () => {
    const r = faults([line("a", 1, "q"), line("a", 3, "q"), line("a", 4, "q")], [line("a", 2, "ok"), line("a", 5, "ok")]);
    expect(r.unanswered.map((u) => u.seq)).toEqual([3]);
    expect(r.questions).toBe(3);
  });
  it("takes an answer that came after the window's end", () => {
    expect(faults([line("a", 1, "q", 99)], [line("a", 2, "ok", 130)]).unanswered).toEqual([]);
  });
  it("does not judge a question outside the window", () => {
    expect(faults([line("a", 1, "q", 100)], []).unanswered).toEqual([]);
  });
  it("names an answer that is one of the fixed error sentences, also behind a half answer", () => {
    const r = faults([], [line("a", 2, "The AI stopped."), line("b", 2, "Half.\n\nSay continue."), line("c", 2, "All good")]);
    expect(r.errors.map((e) => [e.threadId, e.key])).toEqual([["a", "aiStopped"], ["b", "turnCut"]]);
  });
  it("finds the same message sent three times in one thread, whatever the punctuation", () => {
    const said = ["Post this picture now", "post this picture now!!", "Post  this picture, now"];
    const r = faults([...said.map((t, i) => line("a", i * 2 + 1, t)), ...said.slice(0, 2).map((t, i) => line("b", i * 2 + 1, t))], []);
    expect(r.repeats).toEqual([{ key: "a", n: 3 }]);
    expect(JSON.stringify(r.repeats)).not.toContain("picture");
  });
  it("is not fooled by short yeses and shortcut buttons", () => {
    const thrice = (t: string, id: string) => [1, 3, 5].map((s) => line(id, s, t));
    expect(faults([...thrice("بەڵێ", "a"), ...thrice("Today's orders", "b")], [], { buttons: new Set(["today s orders"]) }).repeats).toEqual([]);
  });
});

describe("what is worth telling", () => {
  it("names only what is new or worse and over its threshold, most serious first, biggest rise first", () => {
    const hits = (key: string, n: number) => Array.from({ length: n }, () => ({ key, at: "ws1" }));
    const f = findings(
      { chat_run: tally(hits("make_post", 9)), publish: tally([...hits("IG file", 3), ...hits("FB limit", 8), ...hits("TT unknown", 1), ...hits("YT file", 5)]) },
      { publish: { "IG file": 2, "YT file": 5 } },
    );
    expect(f.map((x) => [x.signal, x.key, x.n, x.before])).toEqual([["publish", "FB limit", 8, 0], ["publish", "IG file", 3, 2], ["chat_run", "make_post", 9, 0]]);
  });
  it("keeps at most three different places per key", () => {
    expect(tally(["a", "a", "b", "c", "d"].map((at) => ({ key: "k", at }))).k).toEqual({ n: 5, at: ["a", "b", "c"] });
  });
  it("sees the shop whose bot sent nothing", () => {
    const inbound = [{ storeId: "s1", tenantId: "w1" }, { storeId: "s1", tenantId: "w1" }, { storeId: "s2", tenantId: "w2" }];
    expect(tally(silentBots(inbound, new Set(["s2"])))).toEqual({ s1: { n: 2, at: ["w1"] } });
  });
  it("counts a connection as unfinished once, and not when it worked on a later try", () => {
    const t = (tenantId: string, at: number, provider = "META_FACEBOOK") => ({ tenantId, provider, at });
    expect(unfinishedConnects([t("a", 1), t("a", 2), t("b", 1), t("c", 5)], [t("b", 3), t("c", 2), t("a", 9, "META_INSTAGRAM")])).toEqual([
      { key: "META_FACEBOOK", at: "a" },
      { key: "META_FACEBOOK", at: "c" },
    ]);
  });
});

describe("the emergencies", () => {
  it("rings for a sharp rise in several places only", () => {
    expect(sharpRise(5, 0, 2)).toBe(true);
    expect(sharpRise(4, 0, 4)).toBe(false);
    expect(sharpRise(20, 0, 1)).toBe(false);
    expect(sharpRise(10, 24 * 5, 5)).toBe(false);
    expect(sharpRise(15, 24 * 5, 5)).toBe(true);
  });
  it("does not ring every day at the hour the same broken accounts fail", () => {
    expect(sharpRise(6, 6, 2, 6)).toBe(false);
    expect(sharpRise(12, 6, 2, 6)).toBe(true);
  });
  it("rings for silence only at a time that is normally busy", () => {
    expect(webhooksSilent(0, [39, 28, 27, 26, 25, 0, 0])).toBe(true);
    // A healthy quiet day: a few buyers with a few messages each.
    expect(webhooksSilent(0, [9, 8, 7, 6, 12, 14, 15])).toBe(false);
    expect(webhooksSilent(0, [0, 0, 40, 0, 1, 0, 2])).toBe(false);
    expect(webhooksSilent(1, [99, 99, 99, 99, 99, 99, 99])).toBe(false);
    expect(webhooksSilent(0, [])).toBe(false);
  });
});

describe("a post that was tried again", () => {
  it("is the same workspace, platform and account, soon after", () => {
    const a = { tenantId: "w", target: "IG", account: "1", at: 0 };
    expect(triedAgain(a, [a])).toBe(false);
    expect(triedAgain(a, [{ ...a, at: 60_000 }])).toBe(true);
    expect(triedAgain(a, [{ ...a, account: null, at: 60_000 }])).toBe(true);
    for (const b of [{ account: "2" }, { target: "FB" }, { tenantId: "x" }, { at: 31 * 60_000 }]) expect(triedAgain(a, [{ ...a, at: 60_000, ...b }])).toBe(false);
  });
});

describe("the report", () => {
  it("is plain text with numbers, names and ids", () => {
    const { subject, text } = reportOf({
      day: "2026-12-14",
      found: [{ signal: "publish", key: "FB reconnect", n: 5, before: 1, at: ["ws1"] }],
      main: { published: { now: 12, before: 9 } },
      unread: ["guard"],
    });
    expect(subject).toContain("1");
    expect(text).toContain("FB reconnect: 5 (دوێنێ 1)");
    expect(text).toContain("ws1");
    expect(text).toContain("12 (9)");
    expect(text).toContain("guard");
  });
  it("never calls a day healthy when a check could not run", () => {
    expect(reportOf({ day: "d", found: [], main: {}, unread: ["chat"] }).subject).not.toBe(reportOf({ day: "d", found: [], main: {}, unread: [] }).subject);
  });
  it("cuts a long list and says how many are left", () => {
    const found = Array.from({ length: 11 }, (_, i) => ({ signal: "repeat" as const, key: `t${i}`, n: 3, before: 0, at: [] }));
    const { text } = reportOf({ day: "d", found, main: {}, unread: [] });
    expect(text).toContain("3 دانەی تر");
    expect(text).not.toContain("t9");
  });
});
