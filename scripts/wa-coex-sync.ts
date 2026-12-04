// One-off: ask Meta to sync contacts + history for a coexistence WhatsApp number that was connected before the connect step did it.
// Usage (on Railway): npx tsx scripts/wa-coex-sync.ts <tenantId>. Prints only ok/error lines, never the token.
import { db } from "@/lib/db";
import { vaultDecrypt } from "@/lib/vault";
import { syncBusinessApp } from "@/lib/whatsapp/cloud";

async function main() {
  const tenantId = process.argv[2];
  if (!tenantId) throw new Error("tenant id missing");
  const store = await db.store.findFirst({ where: { tenantId, waPhoneNumberId: { not: null } }, select: { waPhoneNumberId: true } });
  if (!store?.waPhoneNumberId) throw new Error("no WhatsApp number on this workspace");
  const cred = await db.oAuthCredential.findFirst({ where: { tenantId, provider: "META_WHATSAPP", providerAccountId: store.waPhoneNumberId }, orderBy: { createdAt: "desc" } });
  if (!cred) throw new Error("no WhatsApp credential");
  const r = await syncBusinessApp(store.waPhoneNumberId, vaultDecrypt(cred.tokenEncrypted));
  console.log("contacts:", r.contacts.ok ? "ok" : r.contacts.error);
  console.log("history:", r.history.ok ? "ok" : r.history.error);
  await db.auditLog.create({ data: { tenantId, actor: "SYSTEM", action: "app.whatsapp_sync", reasoning: "Asked Meta to sync WhatsApp Business app contacts and history.", metadata: { contacts: r.contacts.ok ? "ok" : r.contacts.error, history: r.history.ok ? "ok" : r.history.error } } }).catch(() => {});
}

main().then(() => process.exit(0), (e) => { console.error("ERR", e instanceof Error ? e.message : e); process.exit(1); });
