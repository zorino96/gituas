// Runs once when a Next.js server instance starts: every server fault is reported to the platform owner (src/lib/ops/), and the
// "Newest and best" catalog overlay is loaded and kept fresh (src/lib/ai/newest-best/). Node runtime only; a failure here never stops
// the server. Next itself logs uncaughtException and unhandledRejection with console.error, so those are caught that way too.
import type { Instrumentation } from "next";

export async function register(): Promise<void> {
  // The positive form, so the bundler drops the whole branch (and the database client it pulls in) from the edge build.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { catchConsole } = await import("@/lib/ops/catch-all");
      catchConsole();
    } catch (e) {
      console.warn("[fault] console lines are not reported", e instanceof Error ? e.name : "unknown error");
    }
    try {
      const { startOverlayRefresh } = await import("@/lib/ai/newest-best/overlay-db");
      startOverlayRefresh();
    } catch (e) {
      console.warn("[newest-best] overlay refresh not started", e instanceof Error ? e.message : e);
    }
  }
}

/** Only the route's file path and the error's name leave here: no body, query, headers or cookies. */
export const onRequestError: Instrumentation.onRequestError = async (err, _request, context) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { noteRequestError } = await import("@/lib/ops/catch-all");
      noteRequestError(err, context);
    } catch {
      // the request already failed; nothing to add to it
    }
  }
};
