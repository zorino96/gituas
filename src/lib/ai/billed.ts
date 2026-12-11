// What a call to a billed (OpenRouter catalog) model cost, shared by the chat (chat.ts) and the JSON writers (chosen.ts).
import { activeCatalog, catalogModel } from "./catalog";
import { microUsd } from "./models";

/** The catalog entry a model string names: the bare id, or one carrying a provider prefix or a dated suffix (the longest id wins). */
function catalogEntryOf(model: string | null | undefined): ReturnType<typeof catalogModel> {
  if (!model) return null;
  const exact = catalogModel(model);
  if (exact) return exact;
  return [...activeCatalog()].sort((a, b) => b.id.length - a.id.length).find((m) => model.includes(m.id)) ?? null;
}

/**
 * What a billed provider's call cost in USD: its own usage.cost, else the catalog list price of that model, else the dearest list price
 * we know (Opus), never 0.
 */
export const billedCostUsd = (usage: { in: number; out: number }, costUsd?: number | null, model?: string | null): number => {
  if (costUsd != null) return costUsd;
  const m = catalogEntryOf(model);
  if (m) return Math.max(1e-6, (usage.in * m.priceInUsd + usage.out * m.priceOutUsd) / 1e6);
  return Math.max(1, microUsd("opus", usage.in, usage.out)) / 1e6;
};
