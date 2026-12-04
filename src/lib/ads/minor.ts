// Minor units of a currency. A dinar has no subunit (fils are not in circulation), so 10000 IQD is 10000 minor units; USD has cents.
// The same convention as the rest of the app's money columns. Local to the ads code on purpose: it needs nothing else.

const EXPONENT: Record<string, number> = { IQD: 0, USD: 2 };

export const minorExponent = (currency: string): number => EXPONENT[currency.toUpperCase()] ?? 2;

/** 12.34 USD -> 1234; 10000 IQD -> 10000. */
export const toMinor = (amount: number, currency: string): number => Math.round(amount * 10 ** minorExponent(currency));

/** 1234 USD -> 12.34; 10000 IQD -> 10000. */
export const fromMinor = (minor: number, currency: string): number => minor / 10 ** minorExponent(currency);
