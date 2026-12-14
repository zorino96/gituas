import { describe, expect, it } from "vitest";
import { answerLanguageOf, languageOfMessages } from "@/lib/chat/language";
import { systemPrompt } from "@/lib/chat/system";

describe("the language the chat answers in", () => {
  it("knows short Sorani messages by their letters, and stays silent when it cannot tell", () => {
    expect(answerLanguageOf("سڵاو")).toBe("ckb");
    expect(answerLanguageOf("کۆمێنتەکانم")).toBe("ckb");
    expect(answerLanguageOf("بە خۆڕاییە؟")).toBe("ckb");
    expect(answerLanguageOf("أرني التعليقات التي لم يُرد عليها")).toBe("ar");
    expect(answerLanguageOf("How many orders came in today?")).toBe("en");
    expect(answerLanguageOf("ok")).toBeNull();
    expect(answerLanguageOf("سلاو")).toBeNull();
  });
  it("knows Sorani typed in Latin letters", () => {
    for (const t of [
      "Ch hazhmarek conecta ?",
      "Alem bzana TikTok a basha bo froshtn",
      "guy bxo acc hack akay",
      "Na xot ba kurdi bnusa",
      "slaw choni",
      "ba chanda",
      "am posta la instagram bnera",
      "delete bka la page",
      "Nike Air Max 90 chanda la hawler",
      "postakam boost bka please",
    ])
      expect(answerLanguageOf(t), t).toBe("ckb");
  });
  it("still knows real English, also beside names and product names", () => {
    for (const t of [
      "Show my orders",
      "reply to all comments",
      "delete the last post",
      "Thank you",
      "What is my plan?",
      "send a message to Kaka Haya about the order",
      "How much is the Nike Air Max 90?",
      "don't post this in Kurdish",
      "Please write a caption for La Roche Posay",
      "can you connect my TikTok",
    ])
      expect(answerLanguageOf(t), t).toBe("en");
  });
  it("does not call a short or unclear Latin text English: names, products, loan words, other languages", () => {
    for (const t of ["Nike Air Max 90", "The Secret File", "Moon Shine Cosmetics", "Lord of the Rings", "La Roche Posay", "iPhone 15 Pro Max", "boost Instagram", "@zorin.store", "Ich möchte ein Video machen", "Merhaba nasılsın kardeşim", "hello slaw"])
      expect(answerLanguageOf(t), t).toBeNull();
    // Then the app's language decides, not English.
    expect(languageOfMessages(["Moon Shine Cosmetics"], "ckb")).toBe("ckb");
    expect(languageOfMessages(["Moon Shine Cosmetics"], "ar")).toBe("ar");
  });
  it("reads the words around a long Latin product name", () => {
    expect(answerLanguageOf("كم سعر Samsung Galaxy S25 Ultra")).toBe("ar");
    expect(answerLanguageOf("نرخی چەندە Samsung Galaxy S25 Ultra")).toBe("ckb");
  });
  it("names the language of the latest message to the model, whatever the app is set to", () => {
    const base = { lang: "en" as const, uiNames: {}, state: {}, features: {} as never, attachments: [], buttons: { confirm: "Confirm", cancel: "Cancel" }, nowBaghdad: "2026-12-12 18:00" };
    expect(systemPrompt({ ...base, written: "ckb" })).toMatch(/Their latest message is in [^:]*(Sorani|Kurdish)/);
    expect(systemPrompt(base)).not.toContain("Their latest message");
  });
});
