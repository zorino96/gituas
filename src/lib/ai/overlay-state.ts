// The "Newest and best" overlay (key newest-best): what the 14-day job learned about OpenRouter's models, kept in memory next to the
// static catalog (catalog.ts). PURE on purpose (no db, no node APIs): catalog.ts imports it and some client components import
// catalog.ts. The database side (loading the overlay row into this state) is overlay-db.ts, the job itself is newest-best/.
//
// The overlay only ADDS models, re-prices known ones and re-points the Auto router's roles. It never removes a model: threads and
// workspaces may store any id. An empty or broken overlay is the static catalog exactly as it was before this module existed.

import type { CatalogModel, Modality } from "./catalog";

/** What the Auto router and the picture maker read from the overlay (each optional: absent = the code's own default). */
export interface OverlayRoles {
  /** Cheap text models in the order they are tried (first = preferred). The static AUTO_CHEAP list stays behind them as fallback. */
  cheap?: string[];
  strong?: string;
  video?: string;
  /** The OpenRouter picture model (an image-output model). */
  picture?: string;
}

export interface Overlay {
  v: 1;
  /** Catalog entries the job added (an auto-applied newer version of a model already used, or an approved proposal). */
  models: CatalogModel[];
  /** New list prices (USD per million tokens) of catalog models whose price changed on OpenRouter. */
  prices: Record<string, { in: number; out: number }>;
  roles: OverlayRoles;
  appliedAt?: string;
}

/** The static picture model (image.ts re-exports it); the overlay may move the role to a newer version of the same family. */
export const DEFAULT_PICTURE_MODEL = "google/gemini-nano-banana-2.1";

/** A picture maker the last 14-day scan found (an image-output model on OpenRouter) and what one picture costs, in USD (estimated). */
export interface PictureMaker {
  id: string;
  name: string;
  usd: number;
  /** The maker also reads a picture sent in (it can EDIT one: the chat's edit_picture). Set only when the scan saw an image input. */
  edit?: true;
}

export const emptyOverlay = (): Overlay => ({ v: 1, models: [], prices: {}, roles: {} });

const MODALITIES: readonly Modality[] = ["text", "image", "file", "video"];
const PLANS = ["FREE", "BASIC", "PRO", "MAX"];
const COSTS = ["low", "mid", "high"];
const isId = (s: unknown): s is string => typeof s === "string" && /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/i.test(s) && s.length <= 120;
const pos = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0 && n < 10_000;

/** A catalog entry from stored JSON, or null when anything about it is off (an overlay entry is never free). */
export function sanitizeModel(raw: unknown): CatalogModel | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!isId(r.id) || typeof r.label !== "string" || !r.label.trim() || !Array.isArray(r.inputs)) return null;
  const inputs = r.inputs.filter((m): m is Modality => MODALITIES.includes(m as Modality));
  if (!inputs.includes("text") || r.supportsTools !== true) return null;
  if (typeof r.maxContext !== "number" || !(r.maxContext >= 1_000)) return null;
  if (!PLANS.includes(String(r.minPlan)) || !COSTS.includes(String(r.cost))) return null;
  if (!pos(r.priceInUsd) && r.priceInUsd !== 0) return null;
  if (!pos(r.priceOutUsd)) return null;
  return {
    id: r.id,
    label: r.label.trim().slice(0, 60),
    inputs,
    supportsTools: true,
    maxContext: Math.floor(r.maxContext),
    minPlan: r.minPlan as CatalogModel["minPlan"],
    free: false,
    cost: r.cost as CatalogModel["cost"],
    priceInUsd: r.priceInUsd as number,
    priceOutUsd: r.priceOutUsd,
  };
}

/** An overlay from stored JSON: every part is validated, anything odd is dropped (never thrown). */
export function sanitizeOverlay(raw: unknown): Overlay {
  const out = emptyOverlay();
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  if (Array.isArray(r.models)) {
    for (const m of r.models) {
      const ok = sanitizeModel(m);
      if (ok && !out.models.some((x) => x.id === ok.id)) out.models.push(ok);
    }
  }
  if (r.prices && typeof r.prices === "object") {
    for (const [id, p] of Object.entries(r.prices as Record<string, unknown>)) {
      const q = p as { in?: unknown; out?: unknown } | null;
      if (isId(id) && q && pos(q.out) && (pos(q.in) || q.in === 0)) out.prices[id] = { in: q.in as number, out: q.out };
    }
  }
  if (r.roles && typeof r.roles === "object") {
    const ro = r.roles as Record<string, unknown>;
    if (Array.isArray(ro.cheap)) out.roles.cheap = ro.cheap.filter(isId);
    for (const k of ["strong", "video", "picture"] as const) if (isId(ro[k])) out.roles[k] = ro[k] as string;
  }
  if (typeof r.appliedAt === "string") out.appliedAt = r.appliedAt;
  return out;
}

/** The static list with the overlay on top: re-priced entries, then the added ones (an id already in the static list is never replaced). Pure. */
export function mergeCatalog(base: readonly CatalogModel[], overlay: Overlay): readonly CatalogModel[] {
  if (!overlay.models.length && !Object.keys(overlay.prices).length) return base;
  const priced = base.map((m) => {
    const p = overlay.prices[m.id];
    return p ? { ...m, priceInUsd: p.in, priceOutUsd: p.out } : m;
  });
  const have = new Set(base.map((m) => m.id));
  return [...priced, ...overlay.models.filter((m) => !have.has(m.id)).map((m) => ({ ...m, priceInUsd: overlay.prices[m.id]?.in ?? m.priceInUsd, priceOutUsd: overlay.prices[m.id]?.out ?? m.priceOutUsd }))];
}

// ---------------------------------------------------------------------------------------------------------------------
// The in-memory copy of this server instance

/** How long a loaded overlay is trusted before the next refresh. */
export const OVERLAY_TTL_MS = 5 * 60_000;

let current: Overlay = emptyOverlay();
let loadedAt = 0;
let loader: (() => Promise<void>) | null = null;
let kicked = 0;
let pictureMakers: PictureMaker[] = [];
let mergedFor: { base: readonly CatalogModel[]; overlay: Overlay; merged: readonly CatalogModel[] } | null = null;

/** The picture makers of the last scan report, from stored JSON: anything odd is dropped (never thrown). */
export function sanitizePictureMakers(raw: unknown): PictureMaker[] {
  if (!Array.isArray(raw)) return [];
  const out: PictureMaker[] = [];
  for (const x of raw) {
    const r = x as { id?: unknown; name?: unknown; usd?: unknown; edit?: unknown } | null;
    if (!r || !isId(r.id) || !pos(r.usd) || out.some((o) => o.id === r.id)) continue;
    out.push({ id: r.id, name: typeof r.name === "string" && r.name.trim() ? r.name.trim().slice(0, 60) : r.id, usd: r.usd, ...(r.edit === true ? { edit: true as const } : {}) });
  }
  return out.slice(0, 12);
}

/** Replaces the picture makers kept in memory (the loader, a test). */
export function setPictureMakers(list: PictureMaker[] | null): void {
  pictureMakers = list ?? [];
}
export const getPictureMakers = (): readonly PictureMaker[] => pictureMakers;

export const getOverlay = (): Overlay => current;
export const overlayRoles = (): OverlayRoles => current.roles;

/** Replaces the in-memory overlay (the loader, the job after it applied something, the rollback, a test). */
export function setOverlay(o: Overlay | null, now = Date.now()): void {
  current = o ?? emptyOverlay();
  loadedAt = now;
  mergedFor = null;
}

/** For tests: back to the static catalog and no loader. */
export function resetOverlay(): void {
  current = emptyOverlay();
  loadedAt = 0;
  pictureMakers = [];
  loader = null;
  kicked = 0;
  mergedFor = null;
}

/** overlay-db.ts registers how to fill the state from the database. */
export function registerOverlayLoader(fn: () => Promise<void>): void {
  loader = fn;
}

/** The merged catalog, memoised per (static list, overlay). When the copy is older than the TTL a refresh is started in the background (never awaited, never throws). */
export function activeFrom(base: readonly CatalogModel[], now = Date.now()): readonly CatalogModel[] {
  if (loader && now - loadedAt > OVERLAY_TTL_MS && now - kicked > 30_000) {
    kicked = now;
    void Promise.resolve()
      .then(loader)
      .catch(() => undefined);
  }
  if (mergedFor && mergedFor.base === base && mergedFor.overlay === current) return mergedFor.merged;
  const merged = mergeCatalog(base, current);
  mergedFor = { base, overlay: current, merged };
  return merged;
}
