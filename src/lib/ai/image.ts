// AI pictures: OpenAI's image model through the Images API (the owner's choice: the ChatGPT API
// edits the picture). Text models stay Haiku and Opus; this is the one place a picture is made.
//
//   OPENAI_API_KEY        required (set in Vercel; the feature is off without it)
//   OPENAI_IMAGE_MODEL    default gpt-image-2 (gpt-image-1 is shut down by OpenAI on 2026-10-23,
//                         gpt-image-1.5 on 2026-12-01: see developers.openai.com/api/docs/deprecations)
//   AI_IMAGE_ENABLED=0    switches it off (the key may stay)
//
// With reference pictures the Edits endpoint is used (the product stays as the owner's picture shows
// it); without, the Generations endpoint. Every call costs a few cents, so callers claim a slot first
// (src/lib/ai/slots.ts) and the plan's monthly and daily numbers bound the spend.

import { DEFAULT_PICTURE_MODEL, overlayRoles } from "./overlay-state";
import { allowedPictureModel } from "./picture-models";
import { openAiSizeOf, type EditRatio } from "./picture-edit";
import { ScreenBlocked, screenOrThrow } from "./screen";

export type ImageShape = "square" | "portrait";

const SIZE: Record<ImageShape, string> = { square: "1024x1024", portrait: "1024x1536" };
const ENDPOINT = "https://api.openai.com/v1/images";
const QUALITY = "medium";

// Without an OpenAI key the picture is made through OpenRouter (OPENROUTER_API_KEY, the key the chat already uses):
//   OPENROUTER_IMAGE_MODEL  default google/gemini-nano-banana-2.1 (an image-output model; about 4 cents a picture)
const openaiKey = (): string => process.env.OPENAI_API_KEY?.trim() ?? "";
const openrouterKey = (): string => (process.env.OPENROUTER_ENABLED?.trim() === "0" ? "" : process.env.OPENROUTER_API_KEY?.trim() ?? "");

export function imageEnabled(): boolean {
  return (!!openaiKey() || !!openrouterKey()) && process.env.AI_IMAGE_ENABLED?.trim() !== "0";
}

const OPENROUTER_CHAT = "https://openrouter.ai/api/v1/chat/completions";
/** The static default picture model; the "Newest and best" job may move the role to a newer version of the same family (overlay-state.ts). */
export { DEFAULT_PICTURE_MODEL };
export const pictureModel = (): string => overlayRoles().picture || DEFAULT_PICTURE_MODEL;
const RATIO: Record<ImageShape, string> = { square: "1:1", portrait: "2:3" };

/** The picture through OpenRouter's chat endpoint with image output. Same errors as the OpenAI path. */
async function createImageOpenRouter(key: string, prompt: string, shape: ImageShape, refs: ReferencePicture[], timeoutMs: number, chosen?: string, edit?: { ratio: EditRatio }): Promise<Buffer> {
  // A model the person chose (only one of the offered makers, picture-models.ts) wins; any other id falls back to the default role.
  // An edit only takes a maker that can read a picture (picture-models.ts).
  const model = allowedPictureModel(chosen, !!edit) ?? (process.env.OPENROUTER_IMAGE_MODEL?.trim() || pictureModel());
  // An edit is already worded as one (picture-edit.ts): the make wrapper (a new picture, the product kept) would undo it.
  const text = edit ? prompt : `Make one picture (${shape === "portrait" ? "portrait, 2:3" : "square, 1:1"}). ${refs.length ? "Keep the product exactly as the reference pictures show it. " : ""}${prompt}`;
  const content: unknown[] = [{ type: "text", text }];
  for (const r of refs) content.push({ type: "image_url", image_url: { url: `data:${r.mime};base64,${r.bytes.toString("base64")}` } });
  let res: Response;
  let raw: string;
  try {
    res = await fetch(OPENROUTER_CHAT, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "HTTP-Referer": "https://gituas.com", "X-Title": "Gituas" },
      body: JSON.stringify({ model, messages: [{ role: "user", content }], modalities: ["image", "text"], image_config: { aspect_ratio: edit ? edit.ratio : RATIO[shape] }, usage: { include: true } }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    raw = await res.text();
  } catch (e) {
    throw new ImageError(e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "timeout" : "failed");
  }
  if (!res.ok) {
    if (res.status === 429 || res.status >= 500) throw new ImageError("busy");
    if (res.status === 401 || res.status === 402 || res.status === 403) throw new ImageError("config");
    if (res.status === 400) throw new ImageError("refused");
    throw new ImageError("failed");
  }
  let url: unknown = null;
  let cost: unknown = null;
  let answered = false;
  try {
    const body = JSON.parse(raw) as { choices?: { error?: unknown; message?: { images?: { image_url?: { url?: unknown } }[] } }[]; usage?: { cost?: unknown } };
    const choice = body.choices?.[0];
    answered = !!choice?.message && !choice.error;
    url = choice?.message?.images?.[0]?.image_url?.url;
    cost = body.usage?.cost;
    console.info("[ai-image] usage", JSON.stringify({ via: "openrouter", model, shape, ...(edit ? { edit: edit.ratio } : {}), refs: refs.length, costUsd: body.usage?.cost ?? null }));
  } catch {
    url = null;
  }
  const m = typeof url === "string" ? /^data:image\/[a-z+.-]+;base64,(.+)$/i.exec(url) : null;
  if (!m) {
    const reported = typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null;
    // HTTP 200 with an error in the body (or with no readable body) is a provider in trouble: no model answered and nothing was billed.
    if (!answered && !reported) throw new ImageError("busy");
    // No picture back is how these models refuse (they answer in text instead). That answer is billed all the same.
    throw new ImageError("refused", reported ?? UNREPORTED_REFUSAL_USD);
  }
  return Buffer.from(m[1], "base64");
}

export type ImageFailure = "busy" | "refused" | "config" | "failed" | "timeout";

/** What a text answer instead of a picture is taken to cost when OpenRouter does not say (US dollars). */
export const UNREPORTED_REFUSAL_USD = 0.02;

export class ImageError extends Error {
  /** billedUsd: what a request that gave no picture was billed all the same; unset when nothing was billed. */
  constructor(readonly kind: ImageFailure, readonly billedUsd?: number) {
    super(`image ${kind}`);
    this.name = "ImageError";
  }
}

export interface ReferencePicture {
  bytes: Buffer;
  mime: "image/jpeg" | "image/png" | "image/webp";
}

/** The picture as PNG bytes. Throws ImageError; never echoes the provider's own message. */
export async function createImage(input: { prompt: string; shape: ImageShape; refs?: ReferencePicture[]; /** For the danger filter's audit row. */ tenantId?: string; /** A picture maker the person chose (OpenRouter only); an id outside the offered list is ignored. */ model?: string; /** An EDIT of refs[0] (the prompt is already an edit prompt, picture-edit.ts): the shape is the source's own ratio, nothing is made from scratch. */ edit?: { ratio: EditRatio } }, timeoutMs = 55_000): Promise<Buffer> {
  const key = openaiKey();
  const orKey = openrouterKey();
  if ((!key && !orKey) || process.env.AI_IMAGE_ENABLED?.trim() === "0") throw new ImageError("config");
  const model = process.env.OPENAI_IMAGE_MODEL?.trim() || "gpt-image-2";
  const refs = (input.refs ?? []).slice(0, 4);
  const prompt = input.prompt.trim().slice(0, 3_000);
  if (!prompt) throw new ImageError("failed");
  // The one danger filter (./screen.ts): a blocked prompt is refused here, before OpenAI is called (the same as a refusal by the provider: not billed).
  try {
    await screenOrThrow(prompt, { surface: "image", tenantId: input.tenantId });
  } catch (e) {
    if (e instanceof ScreenBlocked) throw new ImageError("refused");
    throw e;
  }
  if (input.edit && !refs.length) throw new ImageError("failed");
  if (!key) return createImageOpenRouter(orKey, prompt, input.shape, refs, timeoutMs, input.model, input.edit);

  let res: Response;
  try {
    if (refs.length) {
      const form = new FormData();
      form.set("model", model);
      form.set("prompt", prompt);
      form.set("size", input.edit ? openAiSizeOf(input.edit.ratio) : SIZE[input.shape]);
      form.set("quality", QUALITY);
      // The older image models keep the source's details only when asked; gpt-image-2 always does and takes no such field.
      if (input.edit && /^gpt-image-1/.test(model)) form.set("input_fidelity", "high");
      form.set("n", "1");
      refs.forEach((r, i) => form.append("image[]", new Blob([new Uint8Array(r.bytes)], { type: r.mime }), `reference-${i}.${r.mime === "image/png" ? "png" : r.mime === "image/webp" ? "webp" : "jpg"}`));
      res = await fetch(`${ENDPOINT}/edits`, { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(timeoutMs) });
    } else {
      res = await fetch(`${ENDPOINT}/generations`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, prompt, size: SIZE[input.shape], quality: QUALITY, n: 1 }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    }
  } catch (e) {
    throw new ImageError(e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "timeout" : "failed");
  }

  // A picture's body is large: reading it can run past the deadline too.
  let raw: string;
  try {
    raw = await res.text();
  } catch (e) {
    throw new ImageError(e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "timeout" : "failed");
  }
  if (!res.ok) {
    // The code tells the kind of failure; the provider's free text can quote the request, so it is never kept.
    let code = "";
    try {
      const b = JSON.parse(raw) as { error?: { code?: unknown; type?: unknown } };
      code = String(b?.error?.code ?? b?.error?.type ?? "");
    } catch {
      /* not JSON */
    }
    if (res.status === 429 || res.status >= 500) throw new ImageError("busy");
    if (res.status === 401 || res.status === 403) throw new ImageError("config");
    if (/moderation|safety|content_policy|policy/i.test(code) || res.status === 400) throw new ImageError("refused");
    throw new ImageError("failed");
  }
  let b64: unknown;
  try {
    const body = JSON.parse(raw) as { data?: { b64_json?: unknown }[]; usage?: { input_tokens?: unknown; output_tokens?: unknown } };
    b64 = body.data?.[0]?.b64_json;
    // The tokens OpenAI billed: the only record of what a picture really costs (numbers only, no text).
    console.info("[ai-image] usage", JSON.stringify({ model, shape: input.shape, refs: refs.length, in: body.usage?.input_tokens ?? null, out: body.usage?.output_tokens ?? null }));
  } catch {
    b64 = null;
  }
  if (typeof b64 !== "string" || !b64) throw new ImageError("failed");
  return Buffer.from(b64, "base64");
}
