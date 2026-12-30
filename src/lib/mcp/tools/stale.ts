// Over /mcp there is no card. A chat tool that finds, while running, that it cannot do the change answers with the card's sentence
// ("things changed after the card was made"), and the real reason is lost. The same lookups are asked again (reads only: nothing is
// sent or saved), and their refusal is what the AI app is told.
import { NEW } from "@/lib/chat/tools/writes-words";
import { ToolRefusal } from "@/lib/chat/types";
import { BULK } from "@/lib/comments/batch-words";

/** Said when the lookups pass the second time: whatever was in the way has gone, or cannot be named. */
export const NOT_CHECKED = "Nothing was sent or changed: it could not be checked just now (the platform did not answer, or something changed meanwhile). Try again in a moment.";

export const isStaleWords = (text: string): boolean => [...Object.values(NEW.stale), ...Object.values(BULK.stale)].includes(text);

/** The refusal of `check` (the tool's card), or null when it passes or fails in another way. */
export async function refusalOf(check: () => Promise<unknown>): Promise<string | null> {
  try {
    await check();
    return null;
  } catch (e) {
    return e instanceof ToolRefusal ? e.message : null;
  }
}
