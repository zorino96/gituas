// Where a connect stops. Two audit rows next to the existing integrations.connected: one when a person is sent to the platform, one when
// the platform sends them back without a connect. "Started" without "stopped" or "connected" means they left on the platform's own page.
// Only our own codes and a rough device kind are kept; never an address, a platform's words or the browser's full name.
import { db } from "@/lib/db";

/** The Facebook, Instagram, TikTok and other apps' built-in browsers (the same list as IN_APP_UA of src/app/login/in-app.ts, a client file). */
const IN_APP = /FBAN|FBAV|FB_IAB|FBIOS|Instagram|TikTok|musical_ly|Bytedance|Snapchat|Line\/|; wv\)/i;

export function deviceOf(ua: string | null | undefined): { device: "iphone" | "android" | "computer"; inApp: boolean } {
  const s = ua ?? "";
  return { device: /iPhone|iPad|iPod/i.test(s) ? "iphone" : /Android/i.test(s) ? "android" : "computer", inApp: IN_APP.test(s) };
}

export type ConnectStep = "integrations.connect_started" | "integrations.connect_stopped";

/** Never stops a connect: a row that cannot be written is dropped. */
export async function recordConnectStep(step: ConnectStep, o: { tenantId?: string | null; userId?: string | null; provider: string; ua?: string | null; code?: string }): Promise<void> {
  if (!o.tenantId) return;
  try {
    await db.auditLog.create({
      data: { tenantId: o.tenantId, actor: "USER", action: step, userId: o.userId ?? null, metadata: { provider: o.provider, ...deviceOf(o.ua), ...(o.code ? { code: o.code } : {}) } },
    });
  } catch {
    /* counting only */
  }
}
