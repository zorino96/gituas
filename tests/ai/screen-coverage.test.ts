// A new provider path must not be able to bypass the danger filter: every file that talks to an AI vendor is known here, and every
// entry point that carries user-written text calls the filter.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(process.cwd(), "src");
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
const rel = (p: string) => p.slice(SRC.length + 1).split(sep).join("/");

const VENDOR = /api\.kurd\.gg|api\.anthropic\.com|openrouter\.ai|api\.deepseek\.com|api\.openai\.com|generativelanguage\.googleapis\.com|api\.pawan\.krd/;
/** Files that hold a vendor address. Each is reached only through an entry point below, or is not user text (audio in, probes, comments, legal pages). */
const KNOWN = new Set([
  "lib/ai/kurdgg.ts", "lib/ai/deepseek.ts", "lib/ai/alt.ts", "lib/ai/router.ts", "lib/ai/openrouter.ts", "lib/ai/chat.ts", "lib/ai/models.ts",
  "lib/ai/image.ts", "lib/voice/tts.ts", "lib/voice/stt.ts", "lib/integrations/probe.ts", "lib/ai/proofread.ts", "lib/ai/vision.ts",
  "lib/ai/catalog.ts", "lib/ai/credit.ts", "lib/ai/newest-best/models.ts",
  "app/api/cron/ai-models/route.ts", "app/api/cron/voice-lab/route.ts",
  "app/(legal)/i18n/privacy.ar.tsx", "app/(legal)/i18n/privacy.ku.tsx", "app/(legal)/privacy/page.tsx",
  "app/app/actions.ts", "lib/advideo/subject.ts", "lib/advideo/write.ts", "lib/shop/smart.ts",
]);

describe("danger filter coverage", () => {
  it("every file with an AI vendor address is a known one", () => {
    const found = walk(SRC).filter((f) => VENDOR.test(readFileSync(f, "utf8"))).map(rel);
    expect(found.filter((f) => !KNOWN.has(f))).toEqual([]);
  });

  const entry: [string, RegExp][] = [
    ["lib/ai/provider.ts", /screenOrThrow\(call\.user/],
    ["lib/ai/chat.ts", /screenChatMessages\(/],
    ["lib/ai/image.ts", /screenOrThrow\(prompt/],
    ["lib/voice/tts.ts", /screenOrThrow\(text/],
    ["lib/product-research/call.ts", /screenOrThrow\(c\.user/],
  ];
  for (const [file, pattern] of entry) {
    it(`${file} screens before it calls a provider`, () => {
      expect(readFileSync(join(SRC, file), "utf8")).toMatch(pattern);
    });
  }

  it("the provider calls are made only from the layers that screen", () => {
    // kurdggJson / deepseekJson / altJson / routerJson: only completeJson (and the two admin probes) may call them.
    const callers = walk(SRC)
      .filter((f) => /\b(kurdggJson|deepseekJson|altJson|routerJson)\(/.test(readFileSync(f, "utf8")))
      .map(rel)
      .filter((f) => !/^lib\/ai\/(kurdgg|deepseek|alt|router|provider)\.ts$/.test(f));
    expect(callers.filter((f) => !f.startsWith("app/api/cron/"))).toEqual([]);
  });
});
