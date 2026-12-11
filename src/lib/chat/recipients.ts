// Who a private message goes to, read from the card the tool made (the line labelled "To"). The loop uses it for one narrow rule: in a turn that
// read customer text, a message to a person the owner did not name still waits for Confirm (guard.ts messageToOther).

import { NEW } from "./tools/writes-words";
import type { Card } from "./types";

const TO_LABELS = new Set<string>(Object.values(NEW.field.to).map((s) => String(s).trim().toLowerCase()));

/** The names on the card's "To" lines, split at " + ". Empty when the card names nobody. */
export function recipientsOf(card: Pick<Card, "lines">): string[] {
  return card.lines
    .filter((l) => TO_LABELS.has(l.label.trim().toLowerCase()))
    .flatMap((l) => l.value.split(" + "))
    .map((s) => s.trim())
    .filter(Boolean);
}
