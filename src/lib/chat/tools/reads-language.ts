// show_language: puts the three language buttons (Kurdish, Arabic, English) under the answer. Only the person's tap switches the
// language (setLangAction); the model never does, and the conversation stays where it is. Any role may switch its own view.

import { z } from "zod";

import { defineRead, type ReadResult, type ReadTool, type ViewBlock } from "../types";
import { words } from "./writes-common";

const W = {
  working: words("دوگمەکانی زمان ئامادە دەکەم…", "أجهّز أزرار اللغة…", "Getting the language buttons ready…"),
};

const show_language = defineRead({
  name: "show_language",
  description:
    "Shows three buttons under your answer (Kurdish, Arabic, English) so the person can change the app language. Call it when they ask to speak, write or see the app in another language, or to change the language. " +
    "You cannot switch the language yourself: only their tap does, and the conversation stays. Say in one short sentence to tap the language they want, and never claim it changed. It takes no arguments.",
  schema: z.object({}).strict(),
  kinds: ["shop"] as const,
  permission: "read",
  risk: "read",
  label: (lang) => W.working[lang],
  async run(): Promise<ReadResult> {
    const view: ViewBlock[] = [{ kind: "language" }];
    return { data: { shown: true, note: "The buttons are on screen. The person taps one; nothing has changed yet." }, view };
  },
});

export const LANGUAGE_READ_TOOLS: ReadTool[] = [show_language];
