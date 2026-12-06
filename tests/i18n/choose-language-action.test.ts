import { beforeEach, describe, expect, it, vi } from "vitest";

const set = vi.fn();
vi.mock("next/headers", () => ({ cookies: async () => ({ set }) }));
class Redirected extends Error {
  constructor(public to: string) {
    super(to);
  }
}
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Redirected(to);
  },
}));

const remember = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/i18n/ui-lang", () => ({ rememberUiLang: remember }));

import { chooseLangAction } from "@/app/choose-language/actions";

const form = (lang: string | null, next?: string) => {
  const f = new FormData();
  if (lang !== null) f.set("lang", lang);
  if (next !== undefined) f.set("next", next);
  return f;
};
const run = async (f: FormData) => {
  try {
    await chooseLangAction(f);
  } catch (e) {
    if (e instanceof Redirected) return e.to;
    throw e;
  }
  return null;
};

beforeEach(() => {
  set.mockClear();
  remember.mockClear();
});

describe("chooseLangAction", () => {
  it("saves the language for a year and goes to the requested page", async () => {
    expect(await run(form("ar", "/app/billing?invoice=1"))).toBe("/app/billing?invoice=1");
    expect(set).toHaveBeenCalledTimes(1);
    // The owner's language is remembered for the reminder e-mails too (ML-5).
    expect(remember).toHaveBeenCalledWith("ar");
    const [name, value, opts] = set.mock.calls[0];
    expect(name).toBe("gm_lang");
    expect(value).toBe("ar");
    expect(opts).toMatchObject({ path: "/", sameSite: "lax", maxAge: 31_536_000 });
  });

  it("goes to the front page when there is no page, and refuses a next that leaves the site", async () => {
    expect(await run(form("en"))).toBe("/");
    for (const bad of ["https://evil.com/app", "//evil.com", "/\\evil.com", "/choose-language"]) {
      set.mockClear();
      expect(await run(form("ckb", bad)), bad).toBe("/");
      expect(set).toHaveBeenCalledTimes(1);
    }
  });

  it("saves nothing for an unknown language and shows the chooser again", async () => {
    expect(await run(form("fr", "/app"))).toBe("/choose-language?next=%2Fapp");
    expect(await run(form(null, "/app"))).toBe("/choose-language?next=%2Fapp");
    expect(set).not.toHaveBeenCalled();
  });
});
