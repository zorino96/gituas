// The picture makers the chat may offer (and the only ones createImage accepts besides the default role): OpenRouter image-output models the
// 14-day "Newest and best" scan reported, each with its estimated USD per picture (overlay-state.ts keeps the last report), plus the current
// default role. Pictures are billed a flat RENDER_USD.image, so a maker that costs more per picture than that is never offered (revenue
// first: never a loss). Pure apart from the overlay's in-memory state and the environment.

import { RENDER_USD } from "@/lib/billing/economics";

import { DEFAULT_PICTURE_MODEL, getPictureMakers, overlayRoles } from "./overlay-state";

export interface PictureOption {
  id: string;
  name: string;
  /** Estimated USD per picture. */
  usd: number;
}

/** What the default picture model costs when the scan did not list it (about 4 cents a picture: image.ts). */
export const DEFAULT_PICTURE_USD = 0.04;
/** The most options a question offers. */
export const MAX_PICTURE_OPTIONS = 4;

/** The model a picture is made with when nothing was chosen: the environment's, else the overlay's role, else the static default. */
export const defaultPictureModel = (): string => process.env.OPENROUTER_IMAGE_MODEL?.trim() || overlayRoles().picture || DEFAULT_PICTURE_MODEL;

/**
 * The picture makers a person may choose: cheapest first, never dearer than the flat picture price, the default role always among them.
 * `edit`: only makers that also read a picture sent in (the scan marked them; the default role, Nano Banana, always does), for the chat's edit_picture.
 */
export function pictureOptions(opts?: { edit?: boolean }): PictureOption[] {
  const reported = getPictureMakers();
  const byId = new Map<string, PictureOption>();
  for (const m of reported) byId.set(m.id, { id: m.id, name: m.name, usd: m.usd });
  const def = defaultPictureModel();
  if (!byId.has(def)) byId.set(def, { id: def, name: def.slice(def.indexOf("/") + 1), usd: DEFAULT_PICTURE_USD });
  const canEdit = new Set(reported.filter((m) => m.edit).map((m) => m.id));
  canEdit.add(def);
  return [...byId.values()]
    .filter((o) => (!opts?.edit || canEdit.has(o.id)) && o.usd <= RENDER_USD.image)
    .sort((a, b) => a.usd - b.usd || (a.id === def ? -1 : b.id === def ? 1 : 0))
    .slice(0, MAX_PICTURE_OPTIONS);
}

/** The id when it is one of the offered makers, else null (an id outside the list is never used: the caller falls back to the default role). */
export function allowedPictureModel(id: string | null | undefined, edit = false): string | null {
  const v = typeof id === "string" ? id.trim() : "";
  return v && pictureOptions({ edit }).some((o) => o.id === v) ? v : null;
}

/** Whether a picture goes through OpenRouter (and so a model can be chosen): no OpenAI key is set (image.ts then uses OpenAI's own model). */
export const pictureModelChoosable = (): boolean => !process.env.OPENAI_API_KEY?.trim() && !!process.env.OPENROUTER_API_KEY?.trim() && process.env.OPENROUTER_ENABLED?.trim() !== "0";
