// WhatsApp business-scoped user ids (BSUIDs). A buyer who uses a WhatsApp username may be reachable only by
// "CC.<alphanumerics>" (or "CC.ENT.<alphanumerics>" for a parent id); a phone number is plain digits.
// Docs: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids

const BSUID_RE = /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]+$/;

/** True for a BSUID (never for phone digits, which contain no dot). */
export function isBsuid(id: string | null | undefined): boolean {
  return typeof id === "string" && BSUID_RE.test(id);
}

/** The Cloud API's addressing field for one recipient: `recipient` for a BSUID, `to` for a phone number. */
export function recipientField(id: string): { to: string } | { recipient: string } {
  return isBsuid(id) ? { recipient: id } : { to: id };
}
