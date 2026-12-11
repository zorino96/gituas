import type { OrModel } from "@/lib/ai/newest-best/models";

/** An OpenRouter model as the job reads it (prices in USD per million tokens). */
export function orModel(id: string, o: Partial<OrModel> = {}): OrModel {
  return { id, name: o.name ?? id, created: 1_900_000_000, context: 1_000_000, inputs: ["text"], outputs: ["text"], priceIn: 0.1, priceOut: 0.4, priceImage: 0, priceRequest: 0, tools: true, json: true, expires: null, ...o };
}

/** The raw shape of GET /api/v1/models (prices are strings per TOKEN). */
export function rawModel(id: string, o: { in?: number; out?: number; ctx?: number; inputs?: string[]; outputs?: string[]; params?: string[]; expiration?: string | null; image?: string } = {}) {
  return {
    id,
    name: `Vendor: ${id}`,
    created: 1_900_000_000,
    context_length: o.ctx ?? 1_000_000,
    architecture: { input_modalities: o.inputs ?? ["text"], output_modalities: o.outputs ?? ["text"] },
    pricing: { prompt: String((o.in ?? 0.1) / 1e6), completion: String((o.out ?? 0.4) / 1e6), ...(o.image ? { image: o.image } : {}) },
    supported_parameters: o.params ?? ["tools", "response_format"],
    expiration_date: o.expiration ?? null,
  };
}

/** A believable list: 40 filler models plus the given ones. */
export function rawList(extra: ReturnType<typeof rawModel>[]) {
  const filler = Array.from({ length: 40 }, (_, i) => rawModel(`acme/filler-${i}`));
  return { data: [...filler, ...extra] };
}

export const okResponse = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
