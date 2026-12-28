// The contract of the work for other countries: which language the fixed phrases take, and how each currency is written.
import { describe, expect, it } from "vitest";
import { cityLangOf, exponentOf, formatMoney, IRAQ_LANGS, LANGS, phraseLang, SHOP_CURRENCIES, tongueOf, type Lang } from "@/lib/shop/money";

describe("languages", () => {
  it("keeps the five of Iraq and adds Spanish and Portuguese", () => {
    expect(IRAQ_LANGS).toEqual(["ckb", "kmr", "ar", "ku_latn", "en"]);
    expect(LANGS).toEqual([...IRAQ_LANGS, "es", "pt"]);
  });
  it("chooses the fixed phrases for a code", () => {
    for (const l of LANGS) expect(phraseLang(l, "ckb")).toBe(l);
    for (const code of ["fr", "de", "it", "tr", "fil"]) expect(phraseLang(code, "ckb")).toBe("en");
    for (const code of [null, undefined, "", "EN", "pt_BR", "french", "x"]) expect(phraseLang(code, "ckb")).toBe("ckb");
    expect(phraseLang(null, "en")).toBe("en");
  });
  it("names the tongue only when there are no phrases for it", () => {
    expect(tongueOf("fr")).toBe("fr");
    expect(tongueOf("fil")).toBe("fil");
    for (const code of [...LANGS, null, undefined, "", "FR", "french"]) expect(tongueOf(code)).toBeUndefined();
  });
  it("writes city names in Arabic, Sorani or Latin letters", () => {
    expect(LANGS.map(cityLangOf)).toEqual(["ckb", "ckb", "ar", "en", "en", "en", "en"]);
  });
});

describe("money of other countries", () => {
  /** [amount, currency, English, Spanish, Portuguese] */
  const rows: [number, string, string, string, string][] = [
    [1250, "USD", "$12.50", "US$12.50", "US$ 12,50"],
    [125050, "USD", "$1,250.50", "US$1,250.50", "US$ 1.250,50"],
    [900, "USD", "$9", "US$9", "US$ 9"],
    [25000, "IQD", "25,000 IQD", "25,000 IQD", "25.000 IQD"],
    [1250, "EUR", "€12.50", "12,50 €", "12,50 €"],
    [125050, "EUR", "€1,250.50", "1.250,50 €", "1.250,50 €"],
    [1250, "GBP", "£12.50", "£12.50", "£12.50"],
    [1250, "BRL", "R$ 12.50", "R$ 12,50", "R$ 12,50"],
    [125050, "BRL", "R$ 1,250.50", "R$ 1.250,50", "R$ 1.250,50"],
    [25000, "MXN", "$250 MXN", "$250 MXN", "$250 MXN"],
    [125050, "MXN", "$1,250.50 MXN", "$1,250.50 MXN", "$1,250.50 MXN"],
    [4500000, "COP", "$45,000 COP", "$45.000 COP", "$45.000 COP"],
    [1250000, "ARS", "$12,500 ARS", "$12.500 ARS", "$12.500 ARS"],
    [9990, "CLP", "$9,990 CLP", "$9.990 CLP", "$9.990 CLP"],
    [2500, "PEN", "S/ 25", "S/ 25", "S/ 25"],
    [125050, "PEN", "S/ 1,250.50", "S/ 1,250.50", "S/ 1,250.50"],
    [1250, "CHF", "12.50 CHF", "12.50 CHF", "12.50 CHF"],
    [1250, "CAD", "12.50 CAD", "12.50 CAD", "12.50 CAD"],
    [125050, "SEK", "1,250.50 SEK", "1.250,50 SEK", "1.250,50 SEK"],
  ];
  it("writes each currency", () => {
    for (const [minor, cur, en, es, pt] of rows) {
      expect([cur, formatMoney(minor, cur, "en"), formatMoney(minor, cur, "es"), formatMoney(minor, cur, "pt")]).toEqual([cur, en, es, pt]);
    }
  });
  it("puts the sign or code after the number in Kurdish and Arabic", () => {
    const arabic: Lang[] = ["ckb", "kmr", "ar"];
    for (const l of arabic) {
      const n = formatMoney(1250, "USD", l).replace(/ \$$/, "");
      expect(formatMoney(1250, "EUR", l)).toBe(`${n} €`);
      expect(formatMoney(1250, "MXN", l)).toBe(`${n} MXN`);
      expect(formatMoney(1250, "BRL", l)).toBe(`${n} R$`);
    }
    expect(formatMoney(1250, "EUR", "ku_latn")).toBe("12.50 €");
    expect(formatMoney(1250, "CHF", "ku_latn")).toBe("12.50 CHF");
  });
  it("has no cents for the Chilean peso and the dinar only", () => {
    expect(SHOP_CURRENCIES.filter((c) => exponentOf(c) === 0)).toEqual(["CLP", "IQD"]);
    expect(SHOP_CURRENCIES.filter((c) => exponentOf(c) === 2)).toHaveLength(SHOP_CURRENCIES.length - 2);
  });
});
