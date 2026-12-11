// Fills the in-memory overlay (../overlay-state.ts) from the database, and keeps it fresh on this server instance.
// A failed read keeps what is in memory (or the static catalog on a fresh start); it never throws.

import { getOverlay, OVERLAY_TTL_MS, registerOverlayLoader, setOverlay, setPictureMakers } from "../overlay-state";

import { loadLastPictureMakers, loadOverlayRow } from "./store";

export async function refreshOverlayFromDb(): Promise<void> {
  try {
    setOverlay(await loadOverlayRow());
  } catch {
    // Keep the last good copy and try again after the next TTL, so a missing table or a database blip is not retried on every call.
    setOverlay(getOverlay());
  }
  // The picture makers of the last scan report (the chat offers them when a picture is asked for); a failed read keeps the last list.
  try {
    setPictureMakers(await loadLastPictureMakers());
  } catch {
    /* kept as it was */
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
