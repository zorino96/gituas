// The playbook is made of fixed codes only, never free text, so buyer words can never reach the reply prompt.
// Pure: no database, no network, no env.

export const QUESTION_CODES = [
  "price",
  "delivery_fee",
  "delivery_time",
  "size",
  "colour",
  "availability",
  "location",
  "payment",
  "quality",
  "exchange",
] as const;
export const STYLE_CODES = [
  "short_replies",
  "ask_city",
  "ask_size_colour",
  "invite_to_confirm",
  "greet_first",
  "answer_then_next_step",
] as const;
export const TIP_CODES = [
  "add_delivery_fee",
  "add_sizes",
  "add_location",
  "answer_waiting",
  "add_payment_info",
  "add_photos",
  "mark_sold_out",
  "reply_faster",
] as const;

export type QuestionCode = (typeof QUESTION_CODES)[number];
export type StyleCode = (typeof STYLE_CODES)[number];
export type TipCode = (typeof TIP_CODES)[number];

export type PlaybookData = {
  v: 1;
  questions: QuestionCode[];
  styles: StyleCode[];
  tips: TipCode[];
  peakHours: number[];
  stats: { messages: number; orderChats: number };
};

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The known values of a list, in order, each once. */
function known<T>(raw: unknown, ok: (v: unknown) => v is T): T[] {
  return Array.isArray(raw) ? [...new Set(raw.filter(ok))] : [];
}

const oneOf =
  <T extends string>(codes: readonly T[]) =>
  (v: unknown): v is T =>
    (codes as readonly unknown[]).includes(v);

const isHour = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 23;

const count = (v: unknown): number => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : 0);

/** Stored or AI-given data, cleaned. Null when it is not a version 1 playbook; unknown values are dropped. */
export function parsePlaybook(raw: unknown): PlaybookData | null {
  if (!isObject(raw) || raw.v !== 1) return null;
  const stats = isObject(raw.stats) ? raw.stats : {};
  return {
    v: 1,
    questions: known(raw.questions, oneOf(QUESTION_CODES)),
    styles: known(raw.styles, oneOf(STYLE_CODES)),
    tips: known(raw.tips, oneOf(TIP_CODES)).slice(0, 3),
    peakHours: known(raw.peakHours, isHour).slice(0, 3),
    stats: { messages: count(stats.messages), orderChats: count(stats.orderChats) },
  };
}

// Fixed sentences for the reply prompt: no digit, no price figure, offer, discount or delivery promise.
const QUESTION_LINES: Record<QuestionCode, string> = {
  price: "Buyers here often ask about the price.",
  delivery_fee: "Buyers here often ask what delivery costs.",
  delivery_time: "Buyers here often ask when an order arrives.",
  size: "Buyers here often ask about sizes.",
  colour: "Buyers here often ask about colours.",
  availability: "Buyers here often ask whether an item is available.",
  location: "Buyers here often ask where the shop is.",
  payment: "Buyers here often ask how to pay.",
  quality: "Buyers here often ask about quality.",
  exchange: "Buyers here often ask about exchanging or returning an item.",
};
const STYLE_LINES: Record<StyleCode, string> = {
  short_replies: "Short replies have worked well here.",
  ask_city: "Asking for the buyer's city has helped conversations move on.",
  ask_size_colour: "Asking which size and colour the buyer wants has helped conversations move on.",
  invite_to_confirm: "Gently inviting the buyer to confirm the order has worked well here.",
  greet_first: "Starting with a greeting has worked well here.",
  answer_then_next_step: "Answering the question first and then suggesting the next step has worked well here.",
};

/** What the reply AI is told. Tips and busy hours are for the owner only and are never included. */
export function promptLines(data: PlaybookData): string[] {
  return [
    ...data.questions.slice(0, 5).map((c) => QUESTION_LINES[c]),
    ...data.styles.slice(0, 4).map((c) => STYLE_LINES[c]),
  ];
}
