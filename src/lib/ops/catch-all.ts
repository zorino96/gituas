// What nobody reports by hand: a request that failed on the server, and every console.error line. Only the constant words of a line are
// kept; an error's message never is. src/instrumentation.ts installs it.
import { authWords, watchCallbacks } from "./auth-noise";
import { reportFault, reportingFault, scrubKey, type Fault } from "./fault";
import { endedCredential, tellReconnect } from "./tiktok-reconnect";

const g = globalThis as typeof globalThis & { __gituasSeenErrors?: WeakSet<object> };
/** Errors already told as a failed request: Next logs them again right after. */
const seen = (g.__gituasSeenErrors ??= new WeakSet<object>());
const WRAPPED = Symbol.for("gituas.console");

/** Lines that are not a fault, or whose fault is told in a better way. */
const SKIP = [
  /^\[auth\] sign-in failed/, // a wrong password
  /^\[mcp\] (write|rule write|rule card) failed/, // each ends in an "internal" refusal, told by lib/mcp/refusal-log.ts
];

const nameOf = (e: unknown): string => {
  const x = e as { name?: unknown; code?: unknown } | null;
  const word = (v: unknown) => (typeof v === "string" && /^[A-Za-z][A-Za-z0-9_]{0,50}$/.test(v) ? v : "");
  const name = word(x?.name) || "Error";
  const code = word(x?.code);
  return code ? `${name} ${code}` : name;
};

/** The constant words of a logged string: it stops where a value would begin. */
function constantWords(s: string): string {
  const line = s
    .replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g"), "")
    .replace(/^[\s⨯⚠▲✓»○]+/, "")
    .split("\n")[0]
    .replace(/(?<![A-Za-z])'[^']*('|$)|"[^"]*("|$)|`[^`]*(`|$)|«[^»]*(»|$)|“[^”]*(”|$)/g, "…");
  // After the "[tag]", a colon, a brace or a tag starts what somebody else wrote.
  const from = /^\[[^\]]{0,60}\]/.exec(line)?.[0].length ?? 0;
  const cut = line.slice(from).search(/:(\s|$)|[{<]/);
  return (cut < 0 ? line : line.slice(0, from + cut)).trim().slice(0, 100);
}

/** The fault a console.error line stands for, or null. */
export function lineFault(args: readonly unknown[]): Fault | null {
  if (args.some((a) => !!a && typeof a === "object" && seen.has(a))) return null;
  let words = "";
  for (let i = 0; i < args.length && !words; i++) {
    const a = args[i];
    const auth = authWords(a);
    if (auth === "") return null;
    if (auth) words = auth;
    else if (typeof a === "string") {
      words = constantWords(a);
      // Next's own two: the name of what was thrown says which.
      if (/^(uncaughtException|unhandledRejection)$/.test(words)) words = `${words} ${nameOf(args[i + 1])}`;
    } else words = `error ${nameOf(a)}`;
  }
  if (!words || SKIP.some((s) => s.test(words))) return null;
  const key = scrubKey(`log ${words}`);
  return { key, text: `شتێک لە سێرڤەر سەرنەکەوت (${key.slice(4)}).` };
}

/** console.error still prints as before; the line is also reported. */
export function catchConsole(target: { error: (...args: unknown[]) => void } = console): void {
  watchCallbacks();
  const original = target.error as ((...args: unknown[]) => void) & { [WRAPPED]?: true };
  if (original[WRAPPED]) return;
  const wrapped = Object.assign(
    (...args: unknown[]) => {
      original.apply(target, args);
      try {
        if (reportingFault()) return;
        const ended = endedCredential(args[0]);
        if (ended) return void tellReconnect(ended).catch(() => undefined);
        const fault = lineFault(args);
        if (fault) reportFault(fault);
      } catch {
        // never in the way of a log line
      }
    },
    { [WRAPPED]: true as const },
  );
  target.error = wrapped;
}

/** A request that failed: the route's file path and the error's name, nothing of the request. */
export function noteRequestError(err: unknown, context?: { routePath?: string }): void {
  if (err && typeof err === "object") seen.add(err);
  const name = nameOf(err);
  // The person closed the page before the answer was done.
  if (name.startsWith("ResponseAborted")) return;
  const route = (context?.routePath || "unknown route").slice(0, 70);
  reportFault({ key: `server ${route} ${name}`, text: `لاپەڕە یان داواکارییەک لەسەر سێرڤەر بە هەڵە کۆتایی هات (${route}).` });
}
