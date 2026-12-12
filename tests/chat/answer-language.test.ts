import { describe, expect, it } from "vitest";
import { answerLanguageOf } from "@/lib/chat/language";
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
  it("names the language of the latest message to the model, whatever the app is set to", () => {
    const base = { lang: "en" as const, uiNames: {}, state: {}, features: {} as never, attachments: [], buttons: { confirm: "Confirm", cancel: "Cancel" }, nowBaghdad: "2026-12-12 18:00" };
    expect(systemPrompt({ ...base, written: "ckb" })).toMatch(/Their latest message is in [^:]*(Sorani|Kurdish)/);
    expect(systemPrompt(base)).not.toContain("Their latest message");
  });
});
