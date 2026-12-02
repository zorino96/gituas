// Small pure helpers for the browser side of Web Push.

/** The VAPID public key (URL-safe base64) as the bytes pushManager.subscribe wants. */
export function urlBase64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** iPhone/iPad in a normal Safari tab: push exists only for the app added to the Home Screen (iOS 16.4+). */
export function iosNeedsInstall(ua: string, maxTouchPoints: number, standalone: boolean): boolean {
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
  return ios && !standalone;
}
