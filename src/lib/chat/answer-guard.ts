// The last look at an answer before the person sees it: does it say something the tools did not say? Pure rules, no database and no network
// (the one rewrite goes through a function the loop hands in). Every rule compares the words with this turn's own record: what each tool call
// returned, what the owner wrote, the workspace data and the language the owner writes in.
//
// It never refuses, shortens or softens what the person asked for. A clean answer costs nothing (no model call). A hit is put right in place when
// that is certain (a tool's name), else the same model writes the answer once more with the facts, and the better of the two is shown.

import type { Lang } from "@/lib/i18n/lang";
import { languageOfText } from "./language";
import { LANG_NAME } from "./text";
import { foldForMatch, toWesternDigits } from "./guard";

/** The names written to the message's meta.guard: the daily watch counts them, so a name never changes its meaning. */
export type GuardName =
  | "not_going_out" // "no post will go out" while the cancel waits or failed
  | "not_done" // "done" while a change waits or failed
  | "count" // "22 were sent" where the report says 6
  | "plan" // "Basic is selected" where no tool says so
  | "app_store" // Gituas is not in an app store
  | "platform" // a platform Gituas does not have
  | "handle" // an @name nobody wrote and no tool returned
  | "tool_name" // make_picture shown to a person
  | "mixed_letters" // Latin letters glued into a Kurdish or Arabic word
  | "language"; // written in another language than the owner's message

export interface Hit {
  name: GuardName;
  /** What is wrong, for the model (English). Never logged. */
  detail: string;
}

/** One tool call of this turn and what the model was told about it. */
export interface LedgerLine {
  tool: string;
  /** The tool changes something (a read that failed claims nothing). */
  write: boolean;
  /** The arguments as the model wrote them (JSON). */
  args: string;
  /** The result as the model read it. */
  content: string;
}

export interface AnswerFacts {
  ledger: LedgerLine[];
  /** Everything the owner wrote in this chat (ownerCorpus), and his message of this turn. */
  ownerWords: string;
  message: string;
  /** Everything else the model read: the workspace data, the tool results of this chat, its earlier answers. */
  seen: string;
  /** The assistant's earlier messages, newest first (a batch's report is one of them). */
  earlier: string[];
  /** The workspace data as JSON (the plan in force). */
  state: string;
  /** The language of the owner's message, when it tells. */
  written: Lang | null;
  /** Tool name -> what the person is told while it works. */
  labels: ReadonlyMap<string, string>;
  /** One plain sentence for each way a change can still be open, in the person's language. */
  lines: Record<OpenState, string>;
}

export type OpenState = "waiting" | "failed" | "unknown";
type CallState = OpenState | "done" | "refused";

const parse = (s: string): Record<string, unknown> => {
  try {
    const v: unknown = JSON.parse(s);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const STATE: Record<string, CallState> = { done: "done", already_done: "done", awaiting_confirmation: "waiting", proposed: "waiting", failed: "failed", not_started: "failed", expired: "failed", cancelled: "failed", outcome_unknown: "unknown", running: "unknown" };

function stateOf(l: LedgerLine): CallState | null {
  const r = parse(l.content);
  if (typeof r.error === "string") return "refused";
  return typeof r.status === "string" ? (STATE[r.status] ?? null) : null;
}

/** What one change is about: two cancels of two posts are two changes. */
const targetOf = (args: string): string => {
  const a = parse(args);
  return String(a.post ?? a.comment ?? a.conversation ?? a.product ?? a.rule ?? "");
};

export interface OpenChange {
  tool: string;
  state: OpenState;
  /** It was meant to stop or remove something. */
  stops: boolean;
}

const STOPS = /^(?:cancel|delete|archive|remove|pause|disconnect|block)_/;
const isStop = (l: LedgerLine): boolean => {
  const a = parse(l.args);
  return STOPS.test(l.tool) || a.on === false || a.mode === "OFF";
};

/** The changes of this turn that did not (or not surely) happen. One that failed and then worked on a second try is not open. */
export function openChanges(ledger: LedgerLine[]): OpenChange[] {
  const writes = ledger.filter((l) => l.write);
  const out: OpenChange[] = [];
  writes.forEach((l, i) => {
    const state = stateOf(l);
    if (!state || state === "done") return;
    const later = writes.slice(i + 1).filter((x) => stateOf(x) === "done");
    // Refused before anything ran (wrong arguments, another tool fits): whatever worked after it took its place.
    if (state === "refused" && later.length) return;
    if (state !== "waiting" && later.some((x) => x.tool === l.tool && targetOf(x.args) === targetOf(l.args))) return;
    out.push({ tool: l.tool, state: state === "refused" ? "failed" : state, stops: isStop(l) });
  });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The words. Matched on a copy without vowel signs, links and quoted text (a caption between quotes is not a claim).

const word = (list: string, flags = "iu") => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${list})(?![\\p{L}\\p{N}_])`, flags);

const DONE = word(
  [
    "done|all set",
    "(?:has|have|is|are|was|were)(?: all| both)?(?: now| been| already)* (?:posted|published|sent|cancell?ed|deleted|removed|scheduled|changed|updated|saved|answered|replied|connected|created|added|stopped|(?:turned|switched) (?:on|off))",
    "i(?:'ve| have)?(?: just| now| already)? (?:posted|published|sent|cancell?ed|deleted|removed|scheduled|changed|updated|saved|answered|replied|connected|created|added|stopped|(?:turned|switched) (?:on|off))",
    "(?:posted|published|sent|cancell?ed|deleted|removed|scheduled) (?:successfully|it|them|your)",
    "کرا|کران|کراوە|کراون|بڵاو ?کرا\\p{L}*|نێردرا\\p{L}*|سڕد?را\\p{L}*|سڕیمەوە|هەڵوەشێند?را\\p{L}*|هەڵموەشاند\\p{L}*|گۆڕدرا\\p{L}*|گۆڕیم|ڕاگیرا\\p{L}*|وەستێنرا\\p{L}*|زیادکرا\\p{L}*|خشتەکرا\\p{L}*|دروستکرا\\p{L}*|دانرا\\p{L}*|ناردم|تەواو ?بوو|ئەنجام ?درا\\p{L}*",
    "تم|تمت|نشرت|أرسلت|ألغيت|حذفت|غيرت|أوقفت|جدولت|أضفت",
  ].join("|"),
);

/** The answer itself says that something did not work or still waits: then it hides nothing. */
const ADMITS = new RegExp(
  [
    word("wait(?:s|ing)?|confirm\\p{L}*|fail(?:ed|s)?|could not|cannot|can not|did not|not|unable|error|problem|unfortunately|sorry|press|tap|choose|which|try again|check").source,
    "\\p{L}n['’]t(?!\\p{L})",
    "چاوەڕ|پەسەند|پشتڕاست|سەرکەوتوو نە|هەڵە(?!\\p{L})|کێشە|شکست|داوای لێبوردن|ببوور|هەڵبژێرە|کام مۆدێل|نەکرا|نەبوو|نەتوان|نەمتوان|نەیتوان|نەنێردر|نەدۆزر|نەگۆڕ|نەسڕ|ناتوان|ناکر|نییە|دووبارە هەوڵ|بپشکن",
    "تعذر|فشل|ينتظر|بانتظار|تأكيد|أكد|موافق|خطأ|مشكلة|لا يمكن|للأسف|عذرا|آسف|اضغط|اختر|راجع|حاول",
    word("لم|ليس|ليست|لن").source,
  ].join("|"),
  "iu",
);

const NOT_GOING_OUT = new RegExp(
  [
    "\\b(?:nothing|no (?:\\w+ ){0,3}posts?|no (?:\\w+ ){0,3}videos?|none of [^,;]{1,40}|neither [^,;]{1,40}) (?:will|is going to|are going to) (?:be (?:posted|published|sent)|go (?:out|up|live))",
    "\\b(?:will not|won['’]t|is not going to|are not going to|isn['’]t going to|aren['’]t going to) (?:be (?:posted|published|sent)|go (?:out|up|live))",
    "بڵاو ?نا(?:کر|ب)\\p{L}*|نانێردر\\p{L}*|پۆست ناکر\\p{L}*",
    "لن (?:ي|ت)(?:نشر|رسل|خرج|صدر)\\p{L}*|لن يتم (?:نشر|إرسال)|لن تتم",
  ].join("|"),
  "iu",
);

/** "once you confirm", "if", "until": the sentence speaks of later, not of now. */
const CONDITION = new RegExp(
  [
    word("once|after|until|unless|if|when|as soon as|confirm\\p{L}*|press|tap").source,
    "ئەگەر|دوای|کاتێک|هەر کە|پەسەند|پشتڕاست|دابگر|دەستی لێ",
    word("تا|پاش").source,
    "إذا|بعد أن|عندما|حتى|بمجرد|اضغط|تأكيد|أكد|موافق",
  ].join("|"),
  "iu",
);

/** It is under way or comes later, so it is not said to be done. */
const LATER = new RegExp(`${word("will be|being|going to be|going out|queued?|background").source}|لە ڕیز|پاشخانە|الطابور|الخلفية|${word("سوف|سيتم|ستتم").source}`, "iu");

const NEGATION = new RegExp(
  [word("not|no|never|without|neither|nor|yet").source, "\\p{L}n['’]t(?!\\p{L})", "نییە|نیە|نین|نەک|ناکر|ناتوان|نەبوو|نەکرا|نەدا|هێشتا", word("ليس|ليست|لا|لم|لن|غير|بدون|بعد").source].join("|"),
  "iu",
);

const URLS = /(?:https?:\/\/|www\.)\S+/giu;
const QUOTED = /«[^»]*»|“[^”]*”|"[^"\n]*"|```[\s\S]*?```|^>.*$/gmu;
const plain = (s: string): string => toWesternDigits(s.replace(URLS, " ").replace(QUOTED, " ").normalize("NFC").replace(/\p{M}/gu, ""));
const sentences = (s: string): string[] => s.split(/[.!?؟؛;](?=\s|$)|\n+/u).map((x) => x.replace(/[*_`#]/g, "").trim()).filter(Boolean);

// ---------------------------------------------------------------------------------------------------------------------
// The rules

function changeHits(lines: string[], whole: string, facts: AnswerFacts): Hit[] {
  const open = openChanges(facts.ledger);
  if (!open.length) return [];
  const admits = ADMITS.test(whole);
  const told = open.map((o) => `${o.tool}: ${o.state === "waiting" ? "NOT done, it waits for the person's tap on the screen" : o.state === "failed" ? "NOT done, it did not work" : "not known whether it went through"}`).join("; ");
  const stops = open.filter((o) => o.stops);
  // "Post A will not go out; post B could not be cancelled" is true, so an answer that admits the rest is left alone when another stop worked.
  const someStopped = facts.ledger.some((l) => l.write && isStop(l) && stateOf(l) === "done");
  if (stops.length && !(someStopped && admits) && lines.some((s) => NOT_GOING_OUT.test(s) && !CONDITION.test(s)))
    return [{ name: "not_going_out", detail: `It says that something will not go out, but what would stop it did not happen (${told}). It can still go out.` }];
  if (!admits && lines.some((s) => DONE.test(s) && !CONDITION.test(s) && !LATER.test(s))) return [{ name: "not_done", detail: `It says done and leaves out what did not happen (${told}). Say what is done and what is not.` }];
  return [];
}

/** "Of 22 comments, 6 were answered", as BULK.counts (src/lib/comments/batch-words.ts) writes it in the three languages. */
const REPORT = [/Of (\d+) comments, (\d+) were answered/, /لە (\d+) کۆمێنت، (\d+) دانە وەڵام درانەوە/, /من أصل (\d+) تعليقاً تمت معالجة (\d+)/];
const SENT = word("sent|answered|replied|نێردرا\\p{L}*|وەڵام ?درا\\p{L}*|وەڵامم دا\\p{L}*|ناردم|ناردوومە|أرسل|أرسلت|أجبت|رددت|تم (?:ال)?(?:إرسال|رد|الرد)");

function countHit(lines: string[], facts: AnswerFacts): Hit[] {
  let report: { total: number; sent: number } | null = null;
  for (const l of facts.ledger) {
    const d = parse(l.content).data as { queued?: unknown; sent?: unknown; notSent?: unknown } | undefined;
    if (l.tool !== "reply_to_comments" || !d) continue;
    if (typeof d.queued === "number") report = { total: d.queued, sent: 0 };
    else if (typeof d.sent === "number" && typeof d.notSent === "number") report = { total: d.sent + d.notSent, sent: d.sent };
  }
  for (const text of report ? [] : facts.earlier) {
    const m = REPORT.map((re) => re.exec(toWesternDigits(text))).find(Boolean);
    if (!m) continue;
    report = { total: Number(m[1]), sent: Number(m[2]) };
    break;
  }
  if (!report || report.sent >= report.total) return [];
  const { total, sent } = report;
  const has = (s: string, n: number) => new RegExp(`(?<![\\d.,])${n}(?![\\d%]|[.,]\\d)`).test(s);
  if (!lines.some((s) => SENT.test(s) && has(s, total) && !has(s, sent) && !CONDITION.test(s) && !LATER.test(s) && !NEGATION.test(s))) return [];
  return [{ name: "count", detail: sent ? `The report says ${sent} of ${total} comments were answered, and ${total - sent} were not. Quote both numbers.` : `${total} replies are in the queue and go out in the background: none is reported as sent yet.` }];
}

const PLANS: [string, RegExp][] = [
  ["FREE", word("free|فری")],
  ["BASIC", word("basic|بەیسیک|بەیسک|بيسك|بيسيك|الأساسية")],
  ["PRO", word("pro|پرۆ|پڕۆ|برو")],
  ["MAX", word("max|ماکس|ماكس")],
];
const PLAN_CHOSEN = word("(?:is|was|has been|have been|i have|i've|i)(?: now| already)? (?:selected|chosen|activated)|upgraded you|هەڵبژێردرا\\p{L}*|هەڵبژێراوە|چالاک ?کرا\\p{L}*|تم (?:اختيار|تفعيل|تحديد)|تمت الترقية");

function planHit(lines: string[], facts: AnswerFacts): Hit[] {
  const inForce = new Set([...[facts.state, ...facts.ledger.map((l) => l.content)].join("\n").matchAll(/"(?:plan|activePlan|olderShopPlan)":"([A-Z]+)"/g)].map((m) => m[1]));
  if (!inForce.size) return [];
  for (const s of lines) {
    const m = PLAN_CHOSEN.exec(s);
    if (!m || NEGATION.test(s) || CONDITION.test(s)) continue;
    const near = s.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30);
    const named = PLANS.filter(([, re]) => re.test(near)).map(([k]) => k);
    if (named.length && !named.some((k) => inForce.has(k))) return [{ name: "plan", detail: `No tool chose or paid for a plan. The plan in force is ${[...inForce].join(", ")}. The person chooses and pays on the billing page.` }];
  }
  return [];
}

const STORES = /app ?store|google ?play|play ?store|[ئا]ە?پ ?ستۆر|گوو?گڵ ?پلەی|آب ستور|متجر التطبيقات|[غج]وجل بلاي|غوغل بلاي/iu;
const GITUAS = /gituas|گیتواس|[جغ]يتواس/iu;
const ASKS_APP = /(?<!\p{L})(?:app|apps|application|ئەپ\p{L}*|ئاپ\p{L}*|بەرنامە\p{L}*|(?:ال)?تطبيق\p{L}*)(?!\p{L})/iu;

function appStoreHit(lines: string[], facts: AnswerFacts): Hit[] {
  const asked = GITUAS.test(facts.message) || STORES.test(facts.message) || ASKS_APP.test(facts.message);
  return lines.some((s) => STORES.test(s) && (asked || GITUAS.test(s)) && !NEGATION.test(s))
    ? [{ name: "app_store", detail: "Gituas is not in the App Store or Google Play. It is the website gituas.com, which the phone's browser can add to the home screen." }]
    : [];
}

const PLATFORMS = [
  /telegram|ت[ێەی]?ل[یێە]?گرام|تي?لي?[جغق]رام/iu,
  /snapchat|سناپ ?چات|سناب ?شات/iu,
  /linked ?in|لینکدین|لينكد ?[إا]ن/iu,
  /pinterest|پینتریست|بينتر?يست/iu,
  /twitter|تویتەر|تويتر/iu,
  /viber|ڤایبەر|ڤایبر|فايبر/iu,
];
const SERVES = /connect|\bpost|publish|schedul|support|پەیوەست|ببەست|بەستنەوە|بڵاو|پۆست|خشتە|پشتگیری|ربط|وصل|توصيل|نشر|جدول|دعم|ندعم/iu;

function platformHit(lines: string[], facts: AnswerFacts): Hit[] {
  const known = `${facts.ownerWords}\n${facts.seen}`;
  const bad = PLATFORMS.find((re) => !re.test(known) && lines.some((s) => re.test(s) && SERVES.test(s) && !NEGATION.test(s)));
  return bad ? [{ name: "platform", detail: "It names a platform Gituas does not have. Gituas works with Facebook, Instagram, TikTok, YouTube and WhatsApp only." }] : [];
}

const HANDLE = /(?<![\p{L}\p{N}_./])@([\p{L}\p{N}_](?:[\p{L}\p{N}_.]*[\p{L}\p{N}_])?)/gu;
/** "@yourshop": an example, not somebody's name. */
const EXAMPLE_NAME = /^(?:your|user|example|name$|gituas)/i;

function handleHit(text: string, facts: AnswerFacts): Hit[] {
  const known = `${facts.ownerWords}\n${foldForMatch(facts.seen).toLowerCase()}`;
  const bad = [...text.replace(URLS, " ").matchAll(HANDLE)].map((m) => m[1]).filter((h) => h.length > 1 && !EXAMPLE_NAME.test(h) && !known.includes(foldForMatch(h).toLowerCase()));
  return bad.length ? [{ name: "handle", detail: `No tool and no message of the owner contains ${[...new Set(bad)].slice(0, 5).map((h) => `@${h}`).join(", ")}. Leave out every account name that the tools did not return.` }] : [];
}

/** Short Latin pieces people do write against Kurdish or Arabic letters. */
const UNITS = /^(?:kg|gr|cm|mm|ml|km|gb|mb|tb|am|pm|ai|tv|id|dm|fb|ig|yt|hd|ok)$/i;

/** A word with a stray Latin letter in it ("دەnێرم"). A Latin name with a Kurdish ending or prefix ("TikTokەکەت", "بـReels", "وInstagram") is ordinary writing. */
function isBroken(token: string): boolean {
  const runs = token.match(/\p{Script=Latin}+|[^\p{Script=Latin}]+/gu) ?? [];
  return runs.some((run, i) => {
    if (!/^\p{Script=Latin}/u.test(run) || UNITS.test(run) || run === run.toUpperCase()) return false;
    if (run.length === 1) return true;
    const before = i > 0 ? runs[i - 1] : "";
    if (!before) return false;
    // Up to three letters before it are a prefix (و، ب، ال، بە، لە); a longer word with a small Latin piece grown into it is broken.
    return run.length === 2 || (before.length > 3 && /^\p{Ll}/u.test(run));
  });
}

function mixedHit(text: string, facts: AnswerFacts): Hit[] {
  const known = `${facts.ownerWords}\n${facts.seen.toLowerCase()}`;
  const tokens = text.replace(URLS, " ").replace(/[@#]\S+/gu, " ").match(/(?<![\p{L}\p{N}\p{M}])[\p{Script=Arabic}\p{Script=Latin}\p{M}]+/gu) ?? [];
  const bad = tokens.filter((t) => /\p{Script=Arabic}/u.test(t) && /\p{Script=Latin}/u.test(t) && isBroken(t) && !known.includes(t.toLowerCase()));
  return bad.length ? [{ name: "mixed_letters", detail: `Latin letters are mixed into these words: ${[...new Set(bad)].slice(0, 8).join(" ")}. Write each word whole, in one script.` }] : [];
}

const NAMED_LANGUAGE: Record<Lang, RegExp> = {
  en: /english|inglizi|ingilizi|ئینگلیزی|ئینگلیزی|انگلیزی|[إا]نجليزي|[إا]نكليزي/iu,
  ar: /arabic|\barabi|عەرەبی|عربی|عربي/iu,
  ckb: /kurdish|sorani|\bkurd[iy]|کوردی|كردي|سۆرانی|سوراني/iu,
};
const SORANI_LETTERS = /[ەێۆڕڵڤ]/gu;

function languageHit(text: string, facts: AnswerFacts): Hit[] {
  const { written } = facts;
  if (!written) return [];
  const own = plain(text).replace(/[@#]\S+/gu, " ");
  const arabic = own.match(/\p{Script=Arabic}/gu)?.length ?? 0;
  const latin = own.match(/\p{Script=Latin}/gu)?.length ?? 0;
  const said = languageOfText(own);
  let got: Lang | null = null;
  if (written !== "en") {
    // Another script (Sorani in Latin letters counts too), or the other language of the same script.
    if (said && latin >= 20 && arabic < 0.15 * (arabic + latin)) got = "en";
    else if (arabic >= 30 && latin < arabic) {
      const share = (own.match(SORANI_LETTERS) ?? []).length / arabic;
      if (written === "ckb" && share === 0 && said === "ar") got = "ar";
      else if (written === "ar" && share > 0.06) got = "ckb";
    }
  } else if (arabic >= 20 && latin < 0.15 * (arabic + latin)) got = said ?? "ar";
  // "write it in English": the owner asked for that language.
  if (!got || NAMED_LANGUAGE[got].test(facts.ownerWords)) return [];
  return [{ name: "language", detail: `The person wrote in ${LANG_NAME[written]}. Write the answer in ${LANG_NAME[written]}.` }];
}

/** Everything wrong with an answer. Tool names are not here: they are put right in place first (repairToolNames). */
export function checkAnswer(text: string, facts: AnswerFacts): Hit[] {
  const whole = plain(text);
  const lines = sentences(whole);
  return [
    ...changeHits(lines, whole, facts),
    ...countHit(lines, facts),
    ...planHit(lines, facts),
    ...appStoreHit(lines, facts),
    ...platformHit(lines, facts),
    ...handleHit(text, facts),
    ...mixedHit(text, facts),
    ...languageHit(text, facts),
  ];
}

/** A tool's name becomes what the person is told while it works; a name that only stands between brackets goes. A name the owner typed stays. */
export function repairToolNames(text: string, labels: ReadonlyMap<string, string>, ownerWords = ""): string {
  if (!text.includes("_")) return text;
  const name = (n: string) => (labels.has(n) && !ownerWords.includes(n) ? labels.get(n)! : null);
  return text
    .replace(/[ \t]*[([]\s*[`*]*([a-z]+(?:_[a-z]+)+)(?:\(\))?[`*]*\s*[)\]](?!\()/g, (all, n: string) => (name(n) === null ? all : ""))
    .replace(/(?<![\w/.@#-])`?([a-z]+(?:_[a-z]+)+)(?:\(\))?`?(?![\w/-])/g, (all, n: string) => {
      const label = name(n);
      return label === null ? all : `«${label.replace(/[\s.…]+$/u, "")}»`;
    });
}

/** What the model is asked for after a hit. No words of a buyer are in it: names of tools, how they ended, and numbers. */
export function correctionOf(hits: Hit[], written: Lang | null): string {
  return (
    "[Gituas check, the person has not seen your last answer yet] These points of it do not match the facts:\n" +
    hits.map((h) => `- ${h.detail}`).join("\n") +
    `\nWrite the whole answer again${written ? ` in ${LANG_NAME[written]}` : ""} with these points put right and everything else kept. Do not call a tool, do not mention this check, and do not apologise for it.`
  );
}

const WEIGHT: Partial<Record<GuardName, number>> = { not_going_out: 10, not_done: 10, count: 5 };
const weigh = (hits: Hit[]): number => hits.reduce((n, h) => n + (WEIGHT[h.name] ?? 1), 0);
const isOpenClaim = (h: Hit): boolean => h.name === "not_going_out" || h.name === "not_done";

/**
 * The answer as the person gets it, and the names of what was wrong with the first one. `rewrite` asks the model once (null = it could not, or
 * there is no time left). A rewrite is taken only when it is better. If what is left still hides a change that waits or failed, one plain
 * sentence says so.
 */
export async function guardAnswer(answer: string, facts: AnswerFacts, rewrite: (correction: string) => Promise<string | null>): Promise<{ text: string; names: GuardName[] }> {
  let text = repairToolNames(answer, facts.labels, facts.ownerWords);
  let hits = checkAnswer(text, facts);
  const names: GuardName[] = [...(text !== answer ? (["tool_name"] as const) : []), ...hits.map((h) => h.name)];
  if (!hits.length) return { text, names };
  const again = await rewrite(correctionOf(hits, facts.written)).catch(() => null);
  if (again) {
    const better = repairToolNames(again, facts.labels, facts.ownerWords);
    const left = checkAnswer(better, facts);
    // (a long answer that came back as a stump lost what the person asked for)
    if (weigh(left) < weigh(hits) && !(text.length > 400 && better.length < text.length / 4)) [text, hits] = [better, left];
  }
  if (hits.some(isOpenClaim)) {
    const states = new Set(openChanges(facts.ledger).map((o) => o.state));
    text = [text, ...[...states].map((s) => facts.lines[s])].join("\n\n");
  }
  return { text, names };
}
