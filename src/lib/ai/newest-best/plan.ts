// The decision of the "Newest and best" job: given OpenRouter's list and what the app uses now, which changes are SAFE to apply by
// themselves and which are only PROPOSED. Pure: no network, no database, no clock (now is a parameter). The rules:
//
//   APPLIED (at most `cap` per run): a NEWER version of the same family as a model the router or the catalog already uses
//   (deepseek-v4.1-flash -> v4.2-flash, claude-opus-5.5 -> 5.6, gemini-nano-banana-2.1 -> 2.2) that reads at least what the old one read,
//   keeps tool support, and costs at most 1.5x. Plus a refresh of changed list prices of catalog models (one change per run).
//   PROPOSED (never applied here): a new family whose quality is unknown (cheaper text, cheaper vision, a new strong model, a cheaper
//   video writer, a cheaper picture maker), an upgrade that is dearer than 1.5x, and any upgrade past the cap.
//   REPORTED: the cheapest picture makers and video generators found.
//
// Nothing is ever removed. A new catalog entry gets the minPlan of the model it replaces, is never free, and carries real prices.

import type { CatalogModel } from "../catalog";
import { RENDER_USD } from "@/lib/billing/economics";

import { mergeCatalog, type Overlay } from "../overlay-state";

import { compareVersion, parseId } from "./family";
import { blendedPrice, catalogInputs, chatCapable, eligible, MIN_STRONG_CONTEXT, pictureCapable, pictureCostUsd, providerOf, videoGenerator, videoWriterCapable, visionCapable, type OrModel } from "./models";

export type Slot = "cheap-text" | "cheap-vision" | "strong" | "video" | "picture";

export interface RoleState {
  cheap: string[];
  strong: string;
  video: string;
  picture: string;
}

export interface Change {
  /** swap = a newer version took over a role (and entered the catalog); add = a newer version entered the catalog only; prices = list price refresh. */
  kind: "swap" | "add" | "prices";
  slot?: Slot;
  id?: string;
  from?: string;
  detail: string;
}

export interface Proposal {
  /** `${slot}:${modelId}` */
  id: string;
  slot: Slot;
  modelId: string;
  name: string;
  /** The model it would stand in for. */
  replaces: string;
  /** cheap slots: put it just before this id in the cheap list (absent = at the front). */
  before?: string;
  /** The catalog entry it would add (null for the picture slot: pictures are not catalog models). */
  model: CatalogModel | null;
  why: "new-family" | "dearer-upgrade" | "cap";
  /** Estimated USD per picture (picture slot). */
  estUsd?: number;
  note: string;
}

export interface Option {
  id: string;
  name: string;
  /** Picture makers: the model also takes a picture in (it can edit one). */
  edit?: boolean;
  /** Picture makers: estimated USD per picture. Video generators: USD per request when listed, else USD per million output tokens. */
  usd: number;
  unit: "picture" | "request" | "mtok";
}

export interface PlanInput {
  list: OrModel[];
  /** The static catalog (MODEL_CATALOG). */
  base: readonly CatalogModel[];
  overlay: Overlay;
  roles: RoleState;
  now?: number;
  /** Most applied changes per run. */
  cap?: number;
}

export interface PlanResult {
  overlay: Overlay;
  applied: Change[];
  proposals: Proposal[];
  skipped: string[];
  pictures: Option[];
  videos: Option[];
}

export const MAX_APPLIED = 5;
export const MAX_PRICE_RATIO = 1.5;
const MAX_PROPOSALS = 16;
const MAX_PRICE_UPDATES = 15;
const PRICE_MOVE = 0.05;

export const costLevelOf = (m: Pick<OrModel, "priceIn" | "priceOut">): CatalogModel["cost"] => {
  const b = blendedPrice(m);
  return b <= 0.6 ? "low" : b <= 2.5 ? "mid" : "high";
};

const labelOf = (m: OrModel): string => (m.name.includes(":") ? m.name.slice(m.name.indexOf(":") + 1) : m.name).trim().slice(0, 60) || m.id;

/** The catalog entry for an OpenRouter model, standing in for `replaces` (it never gets a lower plan than the model it replaces, and is never free). */
export function entryFor(m: OrModel, replaces: CatalogModel | null): CatalogModel {
  return {
    id: m.id,
    label: labelOf(m),
    inputs: catalogInputs(m),
    supportsTools: true,
    maxContext: Math.floor(m.context),
    minPlan: replaces?.minPlan ?? "BASIC",
    free: false,
    cost: costLevelOf(m),
    priceInUsd: round(m.priceIn),
    priceOutUsd: round(m.priceOut),
  };
}
const round = (n: number): number => Math.round(n * 10_000) / 10_000;

const clone = (o: Overlay): Overlay => ({ v: 1, models: o.models.map((m) => ({ ...m })), prices: { ...o.prices }, roles: { ...o.roles, ...(o.roles.cheap ? { cheap: [...o.roles.cheap] } : {}) }, appliedAt: o.appliedAt });

/** Whether `c` reads everything `cur` reads, keeps tools and costs at most MAX_PRICE_RATIO of it. */
function compatible(c: OrModel, cur: CatalogModel): { ok: boolean; why: string } {
  const have = catalogInputs(c);
  if (!cur.inputs.every((x) => have.includes(x))) return { ok: false, why: "reads less" };
  if (cur.supportsTools && !c.tools) return { ok: false, why: "no tools" };
  const now = blendedPrice({ priceIn: cur.priceInUsd, priceOut: cur.priceOutUsd });
  if (now > 0 && blendedPrice(c) > now * MAX_PRICE_RATIO) return { ok: false, why: "dearer" };
  return { ok: true, why: "" };
}

/** Newer same-family models of `id`, newest first. */
function newerOf(id: string, list: OrModel[], capable: (m: OrModel) => boolean): OrModel[] {
  const cur = parseId(id);
  if (!cur.family) return [];
  return list
    .filter((m) => m.id !== id && capable(m))
    .filter((m) => {
      const p = parseId(m.id);
      return p.family === cur.family && compareVersion(p.version, cur.version) > 0;
    })
    .sort((a, b) => compareVersion(parseId(b.id).version, parseId(a.id).version) || blendedPrice(a) - blendedPrice(b));
}

export function plan(input: PlanInput): PlanResult {
  const now = input.now ?? Date.now();
  const cap = input.cap ?? MAX_APPLIED;
  const overlay = clone(input.overlay);
  const result: PlanResult = { overlay, applied: [], proposals: [], skipped: [], pictures: [], videos: [] };
  // Only models that pass the basic gate at `now` (trusted provider, no :free, priced, not expiring soon) are ever looked at.
  const list = input.list.filter((m) => eligible(m, now));
  const byId = new Map(list.map((m) => [m.id, m]));
  const catalog = (): readonly CatalogModel[] => mergeCatalog(input.base, overlay);
  const inCatalog = (id: string): CatalogModel | undefined => catalog().find((m) => m.id === id);
  const cheap = (): string[] => overlay.roles.cheap ?? [...input.roles.cheap];
  const roleNow = (): RoleState => ({ ...input.roles, ...overlay.roles, cheap: cheap() } as RoleState);
  const propose = (p: Proposal): void => {
    if (result.proposals.length < MAX_PROPOSALS && !result.proposals.some((x) => x.id === p.id)) result.proposals.push(p);
  };

  // ---- 1. newer versions of what is already used ------------------------------------------------------------------
  type Tracked = { slot: Slot | null; id: string; capable: (m: OrModel) => boolean };
  const r0 = roleNow();
  const tracked: Tracked[] = [
    { slot: "strong", id: r0.strong, capable: (m) => chatCapable(m, MIN_STRONG_CONTEXT) },
    { slot: "video", id: r0.video, capable: videoWriterCapable },
    ...r0.cheap.map((id) => ({ slot: "cheap-text" as Slot, id, capable: (m: OrModel) => chatCapable(m) })),
    ...catalog()
      .filter((m) => ![r0.strong, r0.video, ...r0.cheap].includes(m.id))
      .map((m) => ({ slot: null, id: m.id, capable: (c: OrModel) => chatCapable(c, Math.min(128_000, m.maxContext)) })),
  ];
  const done = new Set<string>();
  let used = 0;
  for (const t of tracked) {
    const cur = inCatalog(t.id);
    if (!cur) continue;
    const cands = newerOf(t.id, list, t.capable);
    if (!cands.length) continue;
    const pick = cands.find((c) => compatible(c, cur).ok);
    const key = `${t.slot ?? "cat"}:${(pick ?? cands[0]).id}`;
    if (done.has(key)) continue;
    done.add(key);
    if (!pick) {
      if (t.slot) {
        const top = cands[0];
        // A newer version that already holds the role (or sits ahead in the cheap list) is not a proposal: it is what the router uses now.
        const rn = roleNow();
        const held = t.slot === "strong" ? rn.strong === top.id : t.slot === "video" ? rn.video === top.id : rn.cheap.indexOf(top.id) !== -1 && rn.cheap.indexOf(top.id) <= rn.cheap.indexOf(t.id);
        if (held && inCatalog(top.id)) continue;
        propose({ id: `${t.slot}:${top.id}`, slot: t.slot, modelId: top.id, name: labelOf(top), replaces: t.id, ...(t.slot === "cheap-text" ? { before: t.id } : {}), model: entryFor(top, cur), why: "dearer-upgrade", note: `${compatible(top, cur).why}; ${round(blendedPrice(top))} vs ${round(blendedPrice({ priceIn: cur.priceInUsd, priceOut: cur.priceOutUsd }))} USD per M tokens (blended)` });
      }
      continue;
    }
    // Already in the catalog and already ahead in its role: nothing to do.
    const rs = roleNow();
    const roleHas = t.slot === "strong" ? rs.strong === pick.id : t.slot === "video" ? rs.video === pick.id : t.slot === "cheap-text" ? rs.cheap.indexOf(pick.id) !== -1 && rs.cheap.indexOf(pick.id) <= rs.cheap.indexOf(t.id) : true;
    const entry = inCatalog(pick.id);
    if (entry && roleHas) continue;
    if (used >= cap) {
      if (t.slot) propose({ id: `${t.slot}:${pick.id}`, slot: t.slot, modelId: pick.id, name: labelOf(pick), replaces: t.id, ...(t.slot === "cheap-text" ? { before: t.id } : {}), model: entryFor(pick, cur), why: "cap", note: `a newer version of ${t.id}; this run already applied ${cap} changes` });
      else result.skipped.push(`cap: ${pick.id}`);
      continue;
    }
    if (!entry) overlay.models.push(entryFor(pick, cur));
    if (t.slot === "strong") overlay.roles.strong = pick.id;
    else if (t.slot === "video") overlay.roles.video = pick.id;
    else if (t.slot === "cheap-text") {
      // In place: the newer version takes the old one's spot, so a newer qwen never jumps ahead of the deepseek that leads the list.
      const rest = rs.cheap.filter((x) => x !== pick.id);
      rest.splice(Math.max(0, rest.indexOf(t.id)), 0, pick.id);
      overlay.roles.cheap = rest;
    }
    used += 1;
    result.applied.push({ kind: t.slot ? "swap" : "add", ...(t.slot ? { slot: t.slot } : {}), id: pick.id, from: t.id, detail: `${t.id} -> ${pick.id} (${round(pick.priceIn)} / ${round(pick.priceOut)} USD per M tokens)` });
  }

  // The picture maker: a newer version of the same family, at most 1.5x per picture.
  {
    const rs = roleNow();
    const cur = byId.get(rs.picture);
    const curCost = cur ? pictureCostUsd(cur) : 0;
    const cands = newerOf(rs.picture, list, pictureCapable);
    const ok = cur ? cands.find((c) => catalogInputs(cur).every((x) => catalogInputs(c).includes(x)) && pictureCostUsd(c) <= RENDER_USD.image && (curCost <= 0 || pictureCostUsd(c) <= curCost * MAX_PRICE_RATIO)) : undefined;
    if (ok && rs.picture !== ok.id) {
      if (used >= cap) {
        propose({ id: `picture:${ok.id}`, slot: "picture", modelId: ok.id, name: labelOf(ok), replaces: rs.picture, model: null, why: "cap", estUsd: pictureCostUsd(ok), note: `a newer version of ${rs.picture}; this run already applied ${cap} changes` });
      } else {
        overlay.roles.picture = ok.id;
        used += 1;
        result.applied.push({ kind: "swap", slot: "picture", id: ok.id, from: rs.picture, detail: `${rs.picture} -> ${ok.id} (about ${pictureCostUsd(ok).toFixed(3)} USD per picture)` });
      }
    } else if (cands.length) {
      const top = cands[0];
      propose({ id: `picture:${top.id}`, slot: "picture", modelId: top.id, name: labelOf(top), replaces: rs.picture, model: null, why: "dearer-upgrade", estUsd: pictureCostUsd(top), note: cur ? `about ${pictureCostUsd(top).toFixed(3)} vs ${curCost.toFixed(3)} USD per picture` : "the current picture model is not in OpenRouter's list" });
    }
  }

  // ---- 2. price refresh of catalog models ---------------------------------------------------------------------------
  {
    let n = 0;
    const moved: string[] = [];
    for (const m of catalog()) {
      const o = byId.get(m.id);
      if (!o || o.priceOut <= 0 || n >= MAX_PRICE_UPDATES || result.applied.length >= cap) continue; // the refresh is one applied change: it shares the per-run cap
      const rin = m.priceInUsd > 0 ? o.priceIn / m.priceInUsd : o.priceIn > 0 ? 99 : 1;
      const rout = o.priceOut / m.priceOutUsd;
      if (rout > 10 || rout < 0.1 || rin > 10 || (m.priceInUsd > 0 && rin < 0.1)) {
        result.skipped.push(`price odd: ${m.id}`);
        continue;
      }
      if (Math.abs(rin - 1) < PRICE_MOVE && Math.abs(rout - 1) < PRICE_MOVE) continue;
      overlay.prices[m.id] = { in: round(o.priceIn), out: round(o.priceOut) };
      moved.push(`${m.id} ${round(m.priceInUsd)}/${round(m.priceOutUsd)} -> ${round(o.priceIn)}/${round(o.priceOut)}`);
      n += 1;
    }
    if (moved.length) result.applied.push({ kind: "prices", detail: `${moved.length} price(s) refreshed: ${moved.join("; ")}`.slice(0, 600) });
  }

  // ---- 3. proposals: new families, never applied --------------------------------------------------------------------
  const rs = roleNow();
  const activeIds = new Set(catalog().map((m) => m.id));
  const isNew = (m: OrModel): boolean => !activeIds.has(m.id);
  const primary = inCatalog(rs.cheap.find((id) => inCatalog(id)) ?? "");
  const primaryPrice = primary ? blendedPrice({ priceIn: primary.priceInUsd, priceOut: primary.priceOutUsd }) : 0;
  if (primary) {
    const cheaper = list.filter((m) => chatCapable(m) && isNew(m) && blendedPrice(m) < primaryPrice).sort((a, b) => blendedPrice(a) - blendedPrice(b));
    for (const m of cheaper.filter((x) => !x.inputs.includes("image")).slice(0, 3)) {
      propose({ id: `cheap-text:${m.id}`, slot: "cheap-text", modelId: m.id, name: labelOf(m), replaces: primary.id, model: entryFor(m, primary), why: "new-family", note: `${round(blendedPrice(m))} vs ${round(primaryPrice)} USD per M tokens (blended); quality not known` });
    }
    const visionNow = rs.cheap.map(inCatalog).filter((x): x is CatalogModel => !!x && x.inputs.includes("image"))[0];
    const visionPrice = visionNow ? blendedPrice({ priceIn: visionNow.priceInUsd, priceOut: visionNow.priceOutUsd }) : Infinity;
    for (const m of list.filter((x) => visionCapable(x) && isNew(x) && blendedPrice(x) < visionPrice).sort((a, b) => blendedPrice(a) - blendedPrice(b)).slice(0, 3)) {
      propose({ id: `cheap-vision:${m.id}`, slot: "cheap-vision", modelId: m.id, name: labelOf(m), replaces: visionNow?.id ?? primary.id, ...(visionNow ? { before: visionNow.id } : {}), model: entryFor(m, visionNow ?? primary), why: "new-family", note: `${round(blendedPrice(m))} vs ${visionNow ? round(visionPrice) : "none"} USD per M tokens (blended); reads pictures; quality not known` });
    }
  }
  const strongNow = inCatalog(rs.strong);
  if (strongNow) {
    const sp = blendedPrice({ priceIn: strongNow.priceInUsd, priceOut: strongNow.priceOutUsd });
    const fresh = list.filter((m) => chatCapable(m, MIN_STRONG_CONTEXT) && isNew(m) && ["anthropic", "openai", "google"].includes(providerOf(m.id)) && now / 1000 - m.created < 90 * 86_400 && blendedPrice(m) <= sp * 2 && blendedPrice(m) >= sp * 0.5);
    for (const m of fresh.sort((a, b) => b.created - a.created).slice(0, 3)) {
      propose({ id: `strong:${m.id}`, slot: "strong", modelId: m.id, name: labelOf(m), replaces: strongNow.id, model: entryFor(m, strongNow), why: "new-family", note: `new strong model, ${round(blendedPrice(m))} vs ${round(sp)} USD per M tokens (blended)` });
    }
  }
  const videoNow = inCatalog(rs.video);
  if (videoNow) {
    const vp = blendedPrice({ priceIn: videoNow.priceInUsd, priceOut: videoNow.priceOutUsd });
    for (const m of list.filter((x) => videoWriterCapable(x) && isNew(x) && blendedPrice(x) < vp).sort((a, b) => blendedPrice(a) - blendedPrice(b)).slice(0, 2)) {
      propose({ id: `video:${m.id}`, slot: "video", modelId: m.id, name: labelOf(m), replaces: videoNow.id, model: entryFor(m, videoNow), why: "new-family", note: `video writer candidate, ${round(blendedPrice(m))} vs ${round(vp)} USD per M tokens (blended); quality not known` });
    }
  }
  const curPic = byId.get(rs.picture);
  const picCost = curPic ? pictureCostUsd(curPic) : Infinity;
  const pics = list.filter(pictureCapable).sort((a, b) => pictureCostUsd(a) - pictureCostUsd(b));
  result.pictures = pics.slice(0, 5).map((m) => ({ id: m.id, name: labelOf(m), usd: round6(pictureCostUsd(m)), unit: "picture" as const, ...(m.inputs.includes("image") ? { edit: true } : {}) }));
  for (const m of pics.filter((x) => x.id !== rs.picture && pictureCostUsd(x) < picCost).slice(0, 3)) {
    propose({ id: `picture:${m.id}`, slot: "picture", modelId: m.id, name: labelOf(m), replaces: rs.picture, model: null, why: "new-family", estUsd: pictureCostUsd(m), note: `about ${pictureCostUsd(m).toFixed(3)} vs ${Number.isFinite(picCost) ? picCost.toFixed(3) : "?"} USD per picture; quality not known` });
  }
  result.videos = list
    .filter(videoGenerator)
    .map((m) => ({ id: m.id, name: labelOf(m), usd: round6(m.priceRequest > 0 ? m.priceRequest : m.priceOut), unit: (m.priceRequest > 0 ? "request" : "mtok") as Option["unit"] }))
    .sort((a, b) => a.usd - b.usd)
    .slice(0, 5);

  if (result.applied.length) overlay.appliedAt = new Date(now).toISOString();
  return result;
}
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** Applies one approved proposal to an overlay (a copy comes back): the entry joins the catalog, the role moves. Pure. */
export function applyProposal(overlay: Overlay, p: Proposal, base: readonly CatalogModel[], baseRoles: RoleState, now = Date.now()): Overlay {
  const o = clone(overlay);
  if (p.model && !mergeCatalog(base, o).some((m) => m.id === p.modelId)) o.models.push({ ...p.model, free: false });
  const cheapNow = o.roles.cheap ?? [...baseRoles.cheap];
  if (p.slot === "strong") o.roles.strong = p.modelId;
  else if (p.slot === "video") o.roles.video = p.modelId;
  else if (p.slot === "picture") o.roles.picture = p.modelId;
  else {
    const rest = cheapNow.filter((x) => x !== p.modelId);
    const at = p.before ? rest.indexOf(p.before) : 0;
    rest.splice(at < 0 ? 0 : at, 0, p.modelId);
    o.roles.cheap = rest;
  }
  o.appliedAt = new Date(now).toISOString();
  return o;
}
