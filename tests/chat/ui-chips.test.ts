import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// "Which model should I make it with?" is quick-reply chips inside the conversation: no Confirm button, no Cancel, no run card while it waits.
// A delete still draws the card with Confirm and Cancel.

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children?: unknown }) => createElement("a", { href }, children as never) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));
vi.mock("@/app/app/lang-actions", () => ({ setLangAction: async () => undefined }));
vi.mock("@/app/app/video/actions", () => ({ videoJobStatusAction: async () => null }));
vi.mock("@/lib/db", () => ({ db: {} }));

import { MessageView } from "@/app/app/assistant/chat-messages";
import { LangProvider } from "@/lib/i18n/client";
import { choiceOf } from "@/lib/chat/media-choice";
import type { MessageDto, RunDto } from "@/lib/chat/types";
import { en } from "@/lib/i18n/en";

const now = Date.now();
const choice = choiceOf(
  "picture",
  [
    { id: "a/cheap", name: "Cheap Maker", usd: 0.03 },
    { id: "b/dear", name: "Dear Maker", usd: 0.08 },
  ],
  "en",
);
const run = (over: Partial<RunDto>): RunDto => ({ id: "r1", tool: "make_picture", risk: "money", title: "Picture", lines: [], status: "PROPOSED", decidedBy: null, tainted: false, expiresAt: new Date(now + 600_000).toISOString(), long: true, ...over });
const message = (runs: RunDto[], text = "Which model should I use? Cheap Maker is the cheapest."): MessageDto => ({ id: "m1", seq: 1, role: "assistant", text, blocks: [], runs, followups: [], attachments: [], createdAt: new Date(now).toISOString() });
const draw = (m: MessageDto) =>
  renderToStaticMarkup(
    createElement(LangProvider, { lang: "en", children: createElement(MessageView, { message: m, now, deciding: {}, decideErrors: {}, onDecide: () => undefined }) } as never),
  );

describe("the model question as chips", () => {
  it("draws one chip per option, the cheapest marked recommended, and no Confirm or Cancel", () => {
    const html = draw(message([run({ choice })]));
    expect(html).toContain("Cheap Maker");
    expect(html).toContain("Dear Maker");
    expect(html).toContain(choice.options[0].badge as string);
    expect(html).toContain("ch-chips");
    expect(html).not.toContain(`>${en.chat.runs.confirm}<`);
    expect(html).not.toContain(`>${en.chat.runs.cancel}<`);
    expect(html).not.toContain('class="ch-run ');
  });

  it("does not repeat the question when the chat already asked it in words, and writes it when the chat said nothing", () => {
    expect(draw(message([run({ choice })]))).not.toContain("ch-choice-q");
    expect(draw(message([run({ choice })], ""))).toContain("ch-choice-q");
  });

  it("draws nothing for a question that expired, and the result card once a chip was tapped", () => {
    expect(draw(message([run({ choice, status: "EXPIRED" })]))).not.toContain("ch-chips");
    const done = draw(message([run({ choice, status: "DONE", decidedBy: "CONFIRMED", resultText: "The picture is ready." })]));
    expect(done).toContain("The picture is ready.");
    expect(done).not.toContain("ch-chips");
  });
});

describe("a delete", () => {
  it("still draws a card with Confirm and Cancel", () => {
    const html = draw(message([run({ tool: "archive_product", risk: "destructive", title: "Hide a product" })], "One thing waits for you."));
    expect(html).toContain(en.chat.runs.confirm);
    expect(html).toContain(en.chat.runs.cancel);
  });
});

describe("a change that ran at once", () => {
  it("shows its result without the 'ran by itself' tag", () => {
    const html = draw(message([run({ status: "DONE", decidedBy: "AUTO", resultText: "Posted." })], "Done."));
    expect(html).toContain("Posted.");
    expect(html).not.toContain(en.chat.runs.auto);
  });
});
