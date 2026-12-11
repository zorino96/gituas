// Editing a picture the owner attached (the chat's edit_picture tool): the prompt that makes the picture model EDIT instead of make,
// and the picture shape that keeps the source's own proportions. Pure: no network, no database.
//
// A make prompt ("Make one picture ... keep the product as the references show it") cannot translate the text on a map, change a
// background or remove an object: the model draws a new picture. An edit prompt says the opposite: the first image is the picture, change
// only what is asked, keep everything else identical. Sorani words are given to the model letter by letter (the chat writes the
// translation first), because a model told only "translate" garbles the Kurdish letters.

/** One text change on the picture: what it says now (optional) and the exact words that must stand there. */
export interface EditText {
  from?: string;
  to: string;
}

const ARABIC_SCRIPT = new RegExp(`[${String.fromCharCode(0x600)}-${String.fromCharCode(0x6ff)}${String.fromCharCode(0x750)}-${String.fromCharCode(0x77f)}]`);
/** Whether the words are written in the Arabic script (Sorani and Arabic): they then run right to left. */
export const isArabicScript = (s: string): boolean => ARABIC_SCRIPT.test(s);

/** The Sorani letters a model most often drops or swaps (r with a tail, l with a cap, e with a hat, o with a hat, ae): named in the prompt, written as code points. */
const SORANI_LETTERS = [0x695, 0x6b5, 0x6ce, 0x6c6, 0x6d5].map((c) => String.fromCharCode(c)).join(" ");

const clean = (s: unknown, max: number): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The texts that really say something (an empty "to" is dropped), cleaned and bounded. */
export function cleanTexts(raw: readonly EditText[] | undefined): EditText[] {
  const out: EditText[] = [];
  for (const t of raw ?? []) {
    const to = clean(t?.to, 300);
    if (!to) continue;
    const from = clean(t?.from, 200);
    out.push(from ? { from, to } : { to });
    if (out.length >= 12) break;
  }
  return out;
}

/**
 * The prompt of an EDIT. `extra` is how many more pictures follow the first (a logo, a second picture): they are material for the edit, never
 * the picture to change.
 */
export function buildEditPrompt(input: { instruction: string; texts?: readonly EditText[]; extra?: number }): string {
  const instruction = clean(input.instruction, 600);
  const texts = cleanTexts(input.texts);
  const parts = [
    "Edit the first attached picture; do not make a new one.",
    `Change ONLY what is asked: ${instruction}.`,
    "Keep everything else identical: layout, colours, fonts, people, product, lighting, and the size and position of every other element.",
  ];
  if (input.extra && input.extra > 0) parts.push(`The other ${input.extra === 1 ? "picture is" : "pictures are"} only material for this edit (for example a logo or a second picture), not the one to change.`);
  if (texts.length) {
    const rtl = texts.some((t) => isArabicScript(t.to));
    const lines = texts.map((t, i) => `${i + 1}. ${t.from ? `Replace "${t.from}" with "${t.to}"` : `Write "${t.to}"`}`);
    parts.push(
      "Text on the picture, to be written exactly as given (copy each word letter by letter; do not translate, shorten, respell or add anything):",
      ...lines,
      rtl ? `The new words are written right-to-left in the Arabic script (Sorani Kurdish or Arabic): letters joined, every letter present, the letters ${SORANI_LETTERS} intact. Keep the old text's size, colour and place; where the old text is replaced, remove it completely first.` : "Keep the old text's size, colour and place; where the old text is replaced, remove it completely first.",
    );
  }
  return parts.join(" ");
}

/** The shapes the picture models take (OpenRouter image_config.aspect_ratio). */
export const EDIT_RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] as const;
export type EditRatio = (typeof EDIT_RATIOS)[number];

/** The supported ratio nearest to the source's own width and height (so a map stays a map, not a square). Nearest in log distance; 1:1 when the size is unknown. */
export function nearestRatio(width: number, height: number): EditRatio {
  if (!(width > 0) || !(height > 0)) return "1:1";
  const want = Math.log(width / height);
  let best: EditRatio = "1:1";
  let gap = Infinity;
  for (const r of EDIT_RATIOS) {
    const [w, h] = r.split(":").map(Number);
    const d = Math.abs(Math.log(w / h) - want);
    if (d < gap - 1e-9) {
      gap = d;
      best = r;
    }
  }
  return best;
}

/** OpenAI's three picture sizes: the one whose orientation matches the ratio. */
export function openAiSizeOf(ratio: EditRatio): "1024x1024" | "1536x1024" | "1024x1536" {
  const [w, h] = ratio.split(":").map(Number);
  return w > h * 1.3 ? "1536x1024" : h > w * 1.3 ? "1024x1536" : "1024x1024";
}
