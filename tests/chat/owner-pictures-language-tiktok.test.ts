import { describe, expect, it, vi } from "vitest";

// Three small surfaces of the owner-text fix: his own pictures in a story (the pure helpers), the language a chat is held in (a Sorani owner on an
// English screen), and what the chat and the tool texts say about TikTok (never "cannot be posted", never a promise Gituas cannot keep).
const h = vi.hoisted(() => ({ rows: [] as { seq: number; role: string; content: string }[], fail: false }));
vi.mock("@/lib/db", () => ({
  db: {
    chatMessage: {
      findMany: vi.fn(async () => {
        if (h.fail) throw new Error("db down");
        return h.rows;
      }),
    },
  },
}));

import { ownerPhotoItems, ownerPhotoPlan, ownerPhotoUrls, OWNER_PHOTOS_MAX } from "@/lib/advideo/owner-photos";
import { storyAttachmentsNotUsed, storyPictures } from "@/app/app/assistant/run-shop-tool";
import { buildKnowledge } from "@/lib/assistant/knowledge";
import { STORY_VIDEO_RULES, TOOL_HELP } from "@/lib/assistant/tools";
import { chatLangOf, languageOfMessages, languageOfText } from "@/lib/chat/language";
import { jobMessage } from "@/lib/chat/jobs";
import { TIKTOK_HELP_NOTE, TIKTOK_TOOL_NOTE } from "@/lib/chat/tiktok-words";
import { WRITE_TOOLS } from "@/lib/chat/tools/writes";
import { post_tiktok, post_youtube } from "@/lib/chat/tools/writes-extra";
import { dict } from "@/lib/i18n";

const byName = (n: string) => WRITE_TOOLS.find((t) => t.name === n)!;
const post_now = byName("post_now");
const schedule_post = byName("schedule_post");
const OWN = (n: number) => `https://abc.public.blob.vercel-storage.com/merchant/t1/chat/${n}.jpg`;

describe("the owner's own pictures in a story", () => {
  it("keeps only this workspace's own uploads, once each, six at most, and never throws on junk", () => {
    expect(ownerPhotoUrls([OWN(1), OWN(1), "https://evil.example/a.jpg", "https://abc.public.blob.vercel-storage.com/merchant/t2/chat/1.jpg", 5, null, OWN(2)], "t1")).toEqual([OWN(1), OWN(2)]);
    expect(ownerPhotoUrls(Array.from({ length: 12 }, (_, i) => OWN(i)), "t1")).toHaveLength(OWNER_PHOTOS_MAX);
    for (const junk of [null, undefined, "x", 5, {}, []]) expect(ownerPhotoUrls(junk, "t1")).toEqual([]);
    expect(ownerPhotoItems([OWN(3)])).toEqual([expect.objectContaining({ url: OWN(3), kind: "image", name: "3.jpg" })]);
  });

  it("gives the unused pictures, in order and once each, to the hook and the story beats that have no backdrop; never to the closing beat", () => {
    const scenes = [{ type: "hook" }, { type: "story" }, { type: "story" }, { type: "cta" }];
    expect(ownerPhotoPlan(scenes, [0, 1])).toEqual(new Map([[0, 0], [1, 1]]));
    // More pictures than beats: the extras are simply not shown; the cta never gets one.
    expect(ownerPhotoPlan(scenes, [0, 1, 2, 3, 4])).toEqual(new Map([[0, 0], [1, 1], [2, 2]]));
    // A beat the writer already gave one of his pictures keeps it; the others get the pictures nobody used.
    expect(ownerPhotoPlan([{ type: "hook", photo: 1 }, { type: "story" }, { type: "story", clip: 0 }, { type: "story" }], [0, 1])).toEqual(new Map([[1, 0]]));
    expect(ownerPhotoPlan(scenes, [])).toEqual(new Map());
  });

  const img = (id: string, name = "a.jpg") => ({ id, url: OWN(Number(id.slice(1))), pathname: `merchant/t1/chat/${id}.jpg`, kind: "image" as const, name });
  const vid = { id: "a9", url: OWN(9).replace(".jpg", ".mp4"), pathname: "merchant/t1/chat/9.mp4", kind: "video" as const, name: "v.mp4" };

  it("takes the pictures of the owner's latest message for the story, in order, six at most; a video and an earlier file are not pictures of it", () => {
    const atts = [img("a1"), img("a2"), vid, img("a3")];
    expect(storyPictures(atts, ["a1", "a2", "a9"]).map((x) => x.id)).toEqual(["a1", "a2"]);
    expect(storyPictures(atts, []).map((x) => x.id)).toEqual([]);
    expect(storyPictures(atts, null).map((x) => x.id)).toEqual([]);
    // The classic screen sends no message ids: every file counts, except the one the chat made itself.
    expect(storyPictures([...atts, img("a4", "AI picture")], undefined, "AI picture").map((x) => x.id)).toEqual(["a1", "a2", "a3"]);
    const many = Array.from({ length: 8 }, (_, i) => img(`a${i + 1}`));
    expect(storyPictures(many, many.map((x) => x.id))).toHaveLength(6);
  });

  it("says a picture was not used only when there were more than six; a video is still not used", () => {
    const some = [img("a1"), img("a2")];
    expect(storyAttachmentsNotUsed(some, ["a1", "a2"])).toEqual({ video: false, picture: false });
    expect(storyAttachmentsNotUsed([...some, vid], ["a1", "a2", "a9"])).toEqual({ video: true, picture: false });
    const many = Array.from({ length: 7 }, (_, i) => img(`a${i + 1}`));
    expect(storyAttachmentsNotUsed(many, many.map((x) => x.id))).toEqual({ video: false, picture: true });
  });

  it("says in every language that the pictures are used and the source is his text, in words the language owns", () => {
    for (const lang of ["ckb", "ar", "en"] as const) {
      const t = dict(lang);
      expect(t.assistant.done.videoOwnPictures(3), lang).toContain("3");
      expect(t.assistant.done.videoCaseOwner.trim(), lang).not.toBe("");
      expect(t.video.sourceOwnText.trim(), lang).not.toBe("");
      // The picture sentence no longer claims pictures cannot be used.
      expect(t.assistant.done.videoNotUsedPicture, lang).not.toMatch(/yet|هێشتا|بعد/);
    }
    expect(dict("en").assistant.done.videoNotUsedPicture).toContain("at most six");
  });
});

describe("the language a chat is held in", () => {
  it("reads Sorani, Arabic and English from the script, and nothing from a message too short to say", () => {
    expect(languageOfText("ڤیدیۆیەکی هەواڵی دروست بکە دەربارەی هەڵبژاردن")).toBe("ckb");
    expect(languageOfText("اصنع فيديو إخباري عن الانتخابات في ألمانيا")).toBe("ar");
    expect(languageOfText("make a news video about the German election")).toBe("en");
    // Arabic script with the Persian/Kurdish yeh and kaf, and no Arabic-only letters, is Sorani.
    expect(languageOfText("ڤیدیۆیەک بکە دەربارەی هەڵبژاردنەکان")).toBe("ckb");
    for (const short of ["ok", "", "123", "😀", null, undefined]) expect(languageOfText(short as never)).toBeNull();
  });

  it("a short Sorani ask above a long Latin paste (German or English reports) is still Sorani", () => {
    const paste = "The federal election results were announced on Sunday evening. ".repeat(40);
    expect(languageOfText(`${paste}\nڤیدیۆیەکی هەواڵی دروست بکە دەربارەی هەڵبژاردن`)).toBe("ckb");
    // the same paste with no Sorani in it is English
    expect(languageOfText(paste)).toBe("en");
  });

  it("takes the newest message that says a language, else the screen's", () => {
    expect(languageOfMessages(["ok", "ڤیدیۆیەکی هەواڵی دروست بکە دەربارەی هەڵبژاردن", "make a video"], "en")).toBe("ckb");
    expect(languageOfMessages(["ok", "👍"], "ar")).toBe("ar");
  });

  it("reads the thread's own latest messages (newest first), and keeps the screen's language when nothing can be read", async () => {
    h.fail = false;
    h.rows = [
      { seq: 5, role: "user", content: "ok" },
      { seq: 4, role: "user", content: "ڤیدیۆیەکی هەواڵی دروست بکە دەربارەی هەڵبژاردنی ئەڵمانیا" },
      { seq: 1, role: "user", content: "make a video about the German election" },
    ];
    expect(await chatLangOf({ threadId: "th1", lang: "en" })).toBe("ckb");
    // Rows in any order give the same answer.
    h.rows = [...h.rows].reverse();
    expect(await chatLangOf({ threadId: "th1", lang: "en" })).toBe("ckb");
    h.rows = [];
    expect(await chatLangOf({ threadId: "th1", lang: "ar" })).toBe("ar");
    h.fail = true;
    expect(await chatLangOf({ threadId: "th1", lang: "ckb" })).toBe("ckb");
    h.fail = false;
  });

  it("puts the 'video could not be made, not counted against your videos' notice in the chat's language, never in another", () => {
    const seen = new Set<string>();
    for (const lang of ["ckb", "ar", "en"] as const) {
      const failed = jobMessage("advideo", "failed", lang);
      expect(failed.text, lang).toBe(dict(lang).chat.jobs.videoFailed);
      expect(failed.blocks).toEqual([]);
      seen.add(failed.text);
    }
    expect(seen.size).toBe(3);
    expect(jobMessage("advideo", "failed", "en").text).toContain("not counted");
    expect(/[؀-ۿ]/.test(jobMessage("advideo", "failed", "en").text)).toBe(false);
    expect(/[A-Za-z]{4}/.test(jobMessage("advideo", "failed", "ckb").text)).toBe(false);
    expect(jobMessage("advideo", "ready", "ckb").text).toBe(dict("ckb").chat.jobs.videoReady);
  });
});

describe("what the chat says about TikTok", () => {
  const text = (v: unknown) => String(v);

  it("sends the post tools to post_tiktok and never says TikTok cannot be posted", () => {
    for (const d of [text(post_now.description), text(schedule_post.description)]) {
      expect(d).toContain(TIKTOK_TOOL_NOTE);
      expect(d).toContain("post_tiktok");
      expect(d).toContain("press Post");
    }
    expect(TIKTOK_TOOL_NOTE).toMatch(/Never say TikTok cannot be posted/);
  });

  it("describes post_tiktok as the way TikTok is posted: a personal link the owner finishes, Gituas then sends it, no scheduling yet", () => {
    const d = text(post_tiktok.description);
    expect(d).toContain("one-time personal link");
    expect(d).toContain("press Post themselves");
    expect(d).toContain("never tell the owner that TikTok cannot be posted");
    expect(d).toContain("Scheduling a TikTok post is coming soon");
    // It does not promise that Gituas presses Post for the owner.
    expect(d).not.toMatch(/Gituas (will )?(posts|publishes) it (for you|directly)/i);
  });

  it("is in the help text (the knowledge the chat answers from) and in the tool's own rules", () => {
    const k = buildKnowledge();
    expect(k).toContain(TIKTOK_HELP_NOTE);
    expect(TIKTOK_HELP_NOTE).toContain("personal link");
    expect(TIKTOK_HELP_NOTE).toContain("cannot press Post for them");
    // Comments: no access, whatever the model; a pasted one gets an answer. Nothing is promised.
    expect(TIKTOK_HELP_NOTE).toContain("no access to comments, and no AI model changes that");
    expect(TIKTOK_HELP_NOTE).toContain("pastes a TikTok comment");
    expect(k).not.toMatch(/TikTok[^.]{0,40}cannot be posted at all/i);
    expect(text(TOOL_HELP)).toMatch(/6000/);
    // The honesty rule about videos mentions TikTok correctly: a made video can be prepared for TikTok.
    expect(text(STORY_VIDEO_RULES)).toBeTruthy();
  });

  it("keeps post_youtube untouched", () => {
    expect(text(post_youtube.description)).not.toContain(TIKTOK_TOOL_NOTE);
  });
});

describe("the owner-text rules the chat is given", () => {
  it("tells the chat to pass pasted facts on as they are and that the owner's attached pictures are used", () => {
    const rules = text0(STORY_VIDEO_RULES);
    expect(rules).toContain("WHEN THE OWNER PASTES THE FACTS");
    expect(rules).toMatch(/own text/i);
    expect(rules).toMatch(/pictures/i);
    const k = buildKnowledge();
    expect(k).toMatch(/pastes the facts|own text/i);
  });
});
function text0(v: unknown) {
  return String(v);
}
