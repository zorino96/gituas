// The real TikTok ids of the plan's places and interests for one ad account: tool/region and tool/interest_category, matched by
// their English names to the catalogue. The lists are kept in memory for a day per ad
// account and goal. The matching itself is pure and tested on its own.

import { ttGet, type ApiResult } from "./tiktok-api";
import { LOCATIONS, itemOf } from "./tiktok-catalogue";

export interface Region {
  id: string;
  name: string;
  parentId: string | null;
  level: string;
}
export interface Interest {
  id: string;
  name: string;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();

/** The region rows of a tool/region answer, whatever the exact field names (VERIFY the response shape on the sandbox). */
export function parseRegions(data: unknown): Region[] {
  const d = (data ?? {}) as Record<string, unknown>;
  const list = (Array.isArray(d.region_info) ? d.region_info : Array.isArray(d.regions) ? d.regions : Array.isArray(d.list) ? d.list : []) as Record<string, unknown>[];
  return list
    .map((r) => ({
      id: String(r.location_id ?? r.region_id ?? r.id ?? ""),
      name: String(r.name ?? r.region_name ?? ""),
      parentId: r.parent_id != null && r.parent_id !== "" ? String(r.parent_id) : null,
      level: String(r.level ?? r.region_level ?? r.area_type ?? "").toUpperCase(),
    }))
    .filter((r) => r.id && r.name);
}

export function parseInterests(data: unknown): Interest[] {
  const d = (data ?? {}) as Record<string, unknown>;
  const list = (Array.isArray(d.interest_categories) ? d.interest_categories : Array.isArray(d.list) ? d.list : []) as Record<string, unknown>[];
  return list
    .map((r) => ({ id: String(r.interest_category_id ?? r.id ?? ""), name: String(r.interest_category_name ?? r.name ?? "") }))
    .filter((r) => r.id && r.name);
}

/** The plan's places as TikTok location ids: a country of the list by its name (the catalogue holds Iraq only); the rest is dropped. */
export function matchPlaces(regions: Region[], labels: string[]): { places: { label: string; id: string }[]; dropped: string[] } {
  const places: { label: string; id: string }[] = [];
  const dropped: string[] = [];
  for (const label of new Set(labels)) {
    const hit = itemOf(LOCATIONS, label) && regions.find((r) => norm(r.name) === norm(label) && (!r.parentId || r.parentId === "0" || r.level.includes("COUNTRY")));
    if (hit) places.push({ label, id: hit.id });
    else dropped.push(label);
  }
  return { places, dropped };
}

export function matchInterests(list: Interest[], labels: string[]): { interests: { label: string; id: string }[]; dropped: string[] } {
  const out: { label: string; id: string }[] = [];
  const dropped: string[] = [];
  for (const label of labels) {
    const hit = list.find((i) => norm(i.name) === norm(label));
    if (hit) {
      if (!out.some((o) => o.id === hit.id)) out.push({ label, id: hit.id });
    } else dropped.push(label);
  }
  return { interests: out, dropped };
}

const DAY = 86_400_000;
const cache = new Map<string, { at: number; value: unknown }>();

async function cached<T>(key: string, load: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < DAY) return { ok: true, data: hit.value as T };
  const r = await load();
  if (r.ok) {
    if (cache.size > 200) cache.clear();
    cache.set(key, { at: Date.now(), value: r.data });
  }
  return r;
}

/** For tests. */
export const clearTargetingCache = () => cache.clear();

export async function loadRegions(token: string, advertiserId: string, objective: string, timeoutMs?: number): Promise<ApiResult<Region[]>> {
  const r = await cached(`region:${advertiserId}:${objective}`, () =>
    ttGet<unknown>(token, "tool/region/", { advertiser_id: advertiserId, placements: ["PLACEMENT_TIKTOK"], objective_type: objective, level_range: "TO_PROVINCE" }, timeoutMs),
  );
  return r.ok ? { ok: true, data: parseRegions(r.data) } : r;
}

export async function loadInterests(token: string, advertiserId: string, timeoutMs?: number): Promise<ApiResult<Interest[]>> {
  const r = await cached(`interest:${advertiserId}`, () =>
    ttGet<unknown>(token, "tool/interest_category/", { advertiser_id: advertiserId, version: 2, placements: ["PLACEMENT_TIKTOK"], language: "en" }, timeoutMs),
  );
  return r.ok ? { ok: true, data: parseInterests(r.data) } : r;
}
