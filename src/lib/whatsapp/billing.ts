// Billing awareness for the WhatsApp business account (G-32). Pure rules, no network: the WhatsApp Business Account node reports
// `primary_funding_id` (the payment method the account is billed to). An empty value means no payment method is attached.
// Meta's pricing page says service messages stop once the free allowance is used when a business has no payment method, so the
// screen warns the owner. A missing field or a refused call never warns: only a clear empty value does.

/**
 * true: the account reports no payment method. false: it reports one. null: the answer does not say (field not returned),
 * so nothing is warned.
 */
export function paymentMissing(body: Record<string, unknown>): boolean | null {
  if (!("primary_funding_id" in body)) return null;
  const v = body.primary_funding_id;
  if (v === null || v === undefined || v === "" || v === 0 || v === "0") return true;
  return false;
}
