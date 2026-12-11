// Fills the in-memory overlay (../overlay-state.ts) from the database, and keeps it fresh on this server instance.
// A failed read keeps what is in memory (or the static catalog on a fresh start); it never throws.

import { getOverlay, OVERLAY_TTL_MS, registerOverlayLoader, setOverlay } from "../overlay-state";

import { loadOverlayRow } from "./store";

export async function refreshOverlayFromDb(): Promise<void> {
  try {
    setOverlay(await loadOverlayRow());
  } catch {
    // Keep the last good copy and try again after the next TTL, so a missing table or a database blip is not retried on every call.
    setOverlay(getOverlay());
  }
}

let started = false;

/** Called once when the server starts (src/instrumentation.ts): registers the lazy loader, loads now, then refreshes every few minutes. */
export function startOverlayRefresh(): void {
  if (started) return;
  started = true;
  registerOverlayLoader(refreshOverlayFromDb);
  void refreshOverlayFromDb();
  const timer = setInterval(() => void refreshOverlayFromDb(), OVERLAY_TTL_MS);
  timer.unref?.();
}
