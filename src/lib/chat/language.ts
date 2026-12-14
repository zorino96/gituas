// The language a chat is really held in. The app's language (the cookie) is the screen's; an owner whose app is English may still write to the chat
// in Sorani, and then the notices that come back about his work (a video that could not be made, what a video request used) must be in the words
// he writes in, not in the screen's. Read from the script of his own latest messages; the app's language is the fallback.

import { db } from "@/lib/db";
import type { Lang } from "@/lib/i18n/lang";

/** Letters only Sorani uses: none of them is Arabic or Persian. */
const SORANI_ONLY = /[ەێۆڕڵڤ]/gu;
/** The Persian/Kurdish forms of kaf and yeh (Arabic writes ك and ي). */
const KURDISH_FORMS = /[کی]/gu;
const ARABIC_FORMS = /[كي]/gu;

/** The fewest letters a message needs before its script says anything. */
const MIN_LETTERS = 8;
/** How many Sorani-only letters settle the language of a text, whatever else is in it. */
const SORANI_PROOF = 4;
/** How many letters in Arabic script count when most of a text is Latin. */
const NAME_AROUND = 4;

// Latin letters are not proof of English: many owners type Sorani in them ("ch hazhmarek conecta?"), and a product or Page name is often English.
// So both sides are told by words. Words that other languages or names use too count once together, however many there are.

/** Sorani as it is typed in Latin letters. Left out on purpose: what is also an English word or a common name (bash, to, am, are, aka, man). */
const KURDISH_WORDS = new Set(
  (
    "slaw silaw slau choni chony chon chonm chonin chawani chaky chaki bashi basha bashm zor supas spas dastxosh dastxoshi gyan guyan " +
    "ch chy chya chiya chanda chande chand chnd chnda bochi bochy kurdi kurdy kwrdi " +
    "krd krdn krdm krdwa kirdwa krdin bka bkay bkam bken bkain bkat bika bikay bikam bikat bkre bkret dakam dakay daka dakat dakain daken dakre dakret akam akay akat akain akre akret " +
    "abe abet dabe dabet nabe nabet habe habet haye hamw hamu hamuy hamwy nya niya nyya " +
    "hazhmar hazhmarm hazhmarek hazhmaraka zhmara zhmaray zhmarai zhmarakam amana awa awana awaya amaya agar wlam walam welam wlami walami wllam " +
    "lagal labar lasar lanaw laser bzana bzanm bzanin dazani dazanm azani azanm nazanm nazani alem alen dalem blem " +
    "bnusa bnwsa bnusm bnwsm binusa bnusin nusin nwsin nusiwa bnera bnere binera bnerm danerm anerm bda bdawa bdarewa bdam bdarawa dadam adat dadat " +
    "xot xom xoy xoman xotan xoyan bxo bxom boxom boxot boxoy mn ewa nrx nrxi nrxy nrxek narx narxi naxer naxir ballm balle ista emro amro bayani sbay sbayne dwene " +
    "awanay amanay tkaya tkaye takaya datwanm datwani atwanm atwani natwanm natwani batwanm btwanm aweet dawet awet damawet amawet datawet atawet bashtrin baxer"
  ).split(" "),
);
/** Sorani endings on any stem (postakam, comentakan, wenakay); other languages have them too, so they count once together. */
const KURDISH_ENDING = /^\p{L}{3,}(?:akan|akam|akat|akay|akanm|akanman|akaman)$/u;
const KURDISH_SHARED = new Set("ba la bo na min chi wa bas kam le kaka haya".split(" "));

const ENGLISH_WORDS = new Set(
  (
    "my your you our they their his her this that these those what when where which who why how is it was were has have had does did can could would should will " +
    "i'm don't doesn't can't isn't it's what's please want need not from about into many much today tomorrow yesterday tonight week month last next all any some there here " +
    "show make give tell write answer create change remove explain thank thanks good morning evening customers comments orders messages posts prices pictures accounts followers"
  ).split(" "),
);
const ENGLISH_SHARED = new Set("the and of for with by on in or at an".split(" "));
/** English verbs a Kurdish sentence borrows ("delete bka"): they say English only where no Kurdish word stands beside them. */
const ENGLISH_BORROWED = new Set("send delete reply add help check connect start stop open close share edit schedule publish".split(" "));

/** Sorani typed in Latin letters, English, or null when the words do not say (a name, a product, two loan words, another language). */
function languageOfLatin(text: string): "ckb" | "en" | null {
  const words = new Set(text.toLowerCase().replace(/’/g, "'").match(/\p{Script=Latin}[\p{Script=Latin}']*/gu) ?? []);
  const count = (test: (w: string) => boolean) => [...words].filter(test).length;
  const shared = (set: Set<string>) => (count((w) => set.has(w)) ? 1 : 0);
  const kurdish = count((w) => KURDISH_WORDS.has(w)) + (count((w) => !KURDISH_WORDS.has(w) && KURDISH_ENDING.test(w)) ? 1 : 0) + shared(KURDISH_SHARED);
  const english = count((w) => ENGLISH_WORDS.has(w)) + shared(ENGLISH_SHARED) + (kurdish ? 0 : count((w) => ENGLISH_BORROWED.has(w)));
  if (kurdish >= 2 && kurdish > english) return "ckb";
  return english >= 2 && english > kurdish ? "en" : null;
}

/**
 * The language a text is written in: Sorani (its own letters, or the Kurdish forms of kaf and yeh), Arabic (Arabic script without them). Mostly Latin
 * letters: what the words say (languageOfLatin). null when it cannot be told ("ok", a number, an emoji, a product's name).
 */
export function languageOfText(text: string | null | undefined): Lang | null {
  if (typeof text !== "string") return null;
  const letters = text.match(/\p{L}/gu) ?? [];
  const arabic = letters.filter((l) => /\p{Script=Arabic}/u.test(l)).length;
  const latin = letters.filter((l) => /\p{Script=Latin}/u.test(l)).length;
  if (arabic + latin < MIN_LETTERS) return null;
  const sorani = (text.match(SORANI_ONLY) ?? []).length;
  // Letters only Sorani has are proof of the owner's own words even inside a long Latin paste (German or English reports pasted with a short Sorani ask).
  if (sorani >= SORANI_PROOF) return "ckb";
  if (latin > arabic) {
    const said = languageOfLatin(text);
    // (a few words in Arabic script around a long Latin name still say the language)
    if (said || arabic < NAME_AROUND) return said;
  }
  if (sorani > 0) return "ckb";
  return (text.match(KURDISH_FORMS) ?? []).length > (text.match(ARABIC_FORMS) ?? []).length ? "ckb" : "ar";
}

/**
 * The language of one message for the model's own answer: as languageOfText, but a short one counts too when it has a letter only Sorani
 * uses (a greeting, a one-word ask). null = not clear.
 */
export function answerLanguageOf(text: string | null | undefined): Lang | null {
  const l = languageOfText(text);
  if (l || typeof text !== "string") return l;
  return (text.match(SORANI_ONLY) ?? []).length > 0 ? "ckb" : null;
}

/** The language of the first of these texts (newest first) that says one, else `fallback`. */
export function languageOfMessages(newestFirst: readonly string[], fallback: Lang): Lang {
  for (const text of newestFirst) {
    const l = languageOfText(text);
    if (l) return l;
  }
  return fallback;
}

/** How many of the owner's latest messages are read for the language. */
const LOOKBACK = 3;

/**
 * The language of this chat: the script of the owner's latest messages in the thread, else the app's language. Never throws (a thread that cannot
 * be read keeps the app's language).
 */
export async function chatLangOf(ctx: { threadId: string; lang: Lang }): Promise<Lang> {
  try {
    const rows = await db.chatMessage.findMany({ where: { threadId: ctx.threadId, role: "user" }, orderBy: { seq: "desc" }, take: LOOKBACK, select: { seq: true, role: true, content: true } });
    // (newest first, whatever order the rows came in)
    const own = rows.filter((r) => r.role === "user").sort((a, b) => b.seq - a.seq).slice(0, LOOKBACK).map((r) => r.content);
    return languageOfMessages(own, ctx.lang);
  } catch {
    return ctx.lang;
  }
}
