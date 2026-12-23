// A buyer's phone as it is shown. Stored international numbers are digits only and get their "+"; a local number of a buyer
// outside Iraq is stored as they wrote it (collect.ts) and is shown that way. No imports: the orders page uses this in the browser.
export const shownPhone = (phone: string): string => (/^[1-9]\d{6,14}$/.test(phone) ? `+${phone}` : phone);
