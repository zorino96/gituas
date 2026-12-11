// Runs once when a Next.js server instance starts. The only job here: load the "Newest and best" catalog overlay and keep it fresh
// (src/lib/ai/newest-best/). Node runtime only; a failure here never stops the server.

export async function register(): Promise<void> {
  // The positive form, so the bundler drops the whole branch (and the database client it pulls in) from the edge build.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { startOverlayRefresh } = await import("@/lib/ai/newest-best/overlay-db");
      startOverlayRefresh();
    } catch (e) {
      console.warn("[newest-best] overlay refresh not started", e instanceof Error ? e.message : e);
    }
  }
}
