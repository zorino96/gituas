import { beforeEach, describe, expect, it, vi } from "vitest";

// What a mail or a notice is written in when nobody is on the page (src/lib/workspace/outside.ts).
const h = vi.hoisted(() => ({ lang: null as string | null, region: null as string | null, down: false }));
vi.mock("@/lib/db", () => ({
  db: {
    tenantUiLang: { findUnique: vi.fn(async () => (h.lang ? { lang: h.lang } : null)) },
    tenant: {
      findUnique: vi.fn(async () => {
        if (h.down) throw new Error("down");
        return { region: h.region };
      }),
    },
  },
}));

import { ownerLangOf } from "@/lib/telegram/owner-util";
import { ownerUiLang } from "@/lib/workspace/outside";

beforeEach(() => Object.assign(h, { lang: null, region: null, down: false }));

describe("the language of a mail or notice", () => {
  it("is the one the owner picked, wherever they are", async () => {
    for (const region of ["outside", "iraq", null]) for (const lang of ["ckb", "ar", "en"]) {
      Object.assign(h, { lang, region });
      expect(await ownerUiLang("t1")).toBe(lang);
    }
  });
  it("is English for someone abroad who never opened the app, and Sorani for everyone else", async () => {
    h.region = "outside";
    expect(await ownerUiLang("t1")).toBe("en");
    expect(await ownerLangOf("t1")).toBe("en");
    expect(await ownerLangOf("t1", "ar")).toBe("ar");
    for (const region of ["iraq", "unknown", null]) {
      h.region = region;
      expect(await ownerUiLang("t1")).toBe("ckb");
      expect(await ownerLangOf("t1")).toBe("ckb");
    }
    Object.assign(h, { region: "outside", down: true });
    expect(await ownerUiLang("t1")).toBe("ckb");
  });
});
