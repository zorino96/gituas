// Model ids as families and versions: "deepseek/deepseek-v4.1-flash" is family "deepseek/deepseek-v#-flash", version [4,1];
// "anthropic/claude-opus-5.5" is "anthropic/claude-opus-#" [5,5]; "qwen/qwen3.7-flash" is "qwen/qwen#-flash" [3,7];
// "openai/gpt-6.2-sol" is "openai/gpt-#-sol" [6,2]; "google/gemini-nano-banana-2.1" is "google/gemini-nano-banana-#" [2,1].
// A newer version of the same family is the only thing the job applies by itself. Pure.

export interface ParsedId {
  provider: string;
  /** The id without its provider. */
  slug: string;
  /** provider/slug with the version replaced by "#"; "" when the id has no version (never auto-upgraded). */
  family: string;
  version: number[];
}

const VERSION_ONLY = /^(v?)(\d+(?:\.\d+)*)$/i;
const VERSION_IN_WORD = /^([a-z]+)(\d+(?:\.\d+)*)$/i;
const DATE = /^\d{6,8}$/;

/** Splits an OpenRouter id. A variant id ("...:free", "...:thinking") has no family: it is never matched. */
export function parseId(id: string): ParsedId {
  const none = (provider: string, slug: string): ParsedId => ({ provider, slug, family: "", version: [] });
  const at = id.indexOf("/");
  if (at <= 0) return none("", id);
  const provider = id.slice(0, at).toLowerCase();
  const slug = id.slice(at + 1).toLowerCase();
  if (slug.includes(":")) return none(provider, slug);
  const tokens = slug.split("-");
  if (tokens.some((t) => DATE.test(t))) return none(provider, slug); // a dated snapshot is not a family member
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const only = VERSION_ONLY.exec(t);
    if (only) {
      const out = [...tokens];
      out[i] = `${only[1].toLowerCase()}#`;
      return { provider, slug, family: `${provider}/${out.join("-")}`, version: only[2].split(".").map(Number) };
    }
    const word = VERSION_IN_WORD.exec(t);
    if (word && word[1].length >= 3) {
      const out = [...tokens];
      out[i] = `${word[1].toLowerCase()}#`;
      return { provider, slug, family: `${provider}/${out.join("-")}`, version: word[2].split(".").map(Number) };
    }
  }
  return none(provider, slug);
}

/** Negative when a is older than b, 0 when equal, positive when newer. Missing parts count as 0 ([5] equals [5,0]). */
export function compareVersion(a: readonly number[], b: readonly number[]): number {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Whether `candidate` is a newer version of the same family as `current`. */
export function isNewerVersion(current: string, candidate: string): boolean {
  const a = parseId(current);
  const b = parseId(candidate);
  return !!a.family && a.family === b.family && compareVersion(b.version, a.version) > 0;
}

/** Words in an id that mark an unfinished or moving build: never applied by themselves. */
const UNSTABLE = /(^|-)(preview|exp|experimental|beta|alpha|latest|test|dev|nightly|rc)(-|$)/i;
export const isUnstableId = (id: string): boolean => UNSTABLE.test(id.slice(id.indexOf("/") + 1));
