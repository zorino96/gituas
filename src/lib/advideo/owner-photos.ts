// The owner's OWN pictures in a story video: the pictures he attached to his request in the chat. They are the story's backdrops before any
// Wikimedia Commons photograph is searched for (the same way an ad uses the owner's reference pictures), and they need no credit line: they are his.
// Pure helpers; the create action keeps the addresses in the spec stub (`ownerPhotos`) and the preparation reads them back.

import { isOwnBlobUrl } from "@/lib/merchant/caption";
import type { RefItem } from "./refs";

/** The most pictures of his own a story uses (the brief holds six photos in all). */
export const OWNER_PHOTOS_MAX = 6;

/**
 * The addresses in a spec stub (or anything that looks like them): only strings that are this workspace's own uploads, once each, at most
 * OWNER_PHOTOS_MAX. Never throws.
 */
export function ownerPhotoUrls(raw: unknown, tenantId: string): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const u of raw) {
    if (typeof u !== "string" || out.includes(u) || !isOwnBlobUrl(u, tenantId)) continue;
    out.push(u);
    if (out.length >= OWNER_PHOTOS_MAX) break;
  }
  return out;
}

/** The addresses as the reference items the brief reads (pictures only). */
export function ownerPhotoItems(urls: readonly string[]): RefItem[] {
  return urls.map((url) => {
    let pathname = "";
    try {
      pathname = new URL(url).pathname;
    } catch {
      /* a relative address has no path to show */
    }
    return { url, pathname, kind: "image" as const, name: pathname.split("/").pop() ?? "", size: 0, uploadedAt: "" };
  });
}

/** The parts of a scene that decide whether it still needs a picture. */
export interface PlanScene {
  type: string;
  photo?: number | null;
  clip?: number | null;
}

/**
 * Which of the owner's pictures (their positions in the brief's photos, `indices`) go behind which beat. A beat the writer already gave one of
 * his pictures (or a clip) keeps it; the pictures nobody used are then given, in order and each once, to the hook and the story beats that have
 * no backdrop, so every picture the owner attached is shown when there are beats enough, and a beat that gets one is never searched on Wikimedia.
 * Returns the scene index to photo index map of the beats that were GIVEN one (not the ones that already had it).
 */
export function ownerPhotoPlan(scenes: readonly PlanScene[], indices: readonly number[]): Map<number, number> {
  const given = new Map<number, number>();
  if (!indices.length) return given;
  const taken = new Set<number>();
  for (const s of scenes) if (typeof s.photo === "number" && indices.includes(s.photo)) taken.add(s.photo);
  const free = indices.filter((i) => !taken.has(i));
  scenes.forEach((s, i) => {
    if (!free.length) return;
    if (s.type !== "hook" && s.type !== "story") return;
    if ((s.photo ?? null) !== null || (s.clip ?? null) !== null) return;
    given.set(i, free.shift()!);
  });
  return given;
}
