// The composer's work, kept in this browser so that leaving the publish page loses nothing.
// One draft per workspace. The photo or video is already in Vercel Blob
// by the time it is kept, so the draft holds its link, never the file. Storage can be missing or
// throw (private windows, blocked site data); every call here survives that and simply keeps nothing.

import { isOwnBlobUrl, YT_PRIVACY, type Target, type YtPrivacy } from "@/lib/merchant/caption";
import { CAROUSEL_MAX } from "@/lib/merchant/carousel";

export type DraftMedia = { url: string; pathname: string; type: "IMAGE" | "VIDEO"; durationSec?: number };

export interface PublishDraft {
  caption: string;
  /** The post's file; with a carousel, the first one (so everything that asks "is there a file" is unchanged). */
  media: DraftMedia | null;
  /** A carousel's whole list (2 to 10 files, in order). Missing (every draft saved before carousels, and every single post) means no list. */
  mediaList?: DraftMedia[];
  targets: Target[];
  productId: string;
  mode: "now" | "later";
  runAtLocal: string;
  /** A 24-hour Story instead of a normal post. Missing (every draft saved before stories) means a normal post. */
  surface?: "FEED" | "STORY";
  /** The accounts ticked, per platform, where there are several. Missing means the composer's own default. */
  accounts?: Partial<Record<Target, string[]>>;
  /** What the person typed or chose for YouTube; null = not touched (the title and description follow the caption). */
  youtube?: { title: string | null; description: string | null; privacy: YtPrivacy | null; madeForKids: boolean | null };
  savedAt: number;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** A draft older than this is dropped rather than restored. */
export const DRAFT_MAX_AGE_MS = 14 * 86_400_000;

const TARGETS: readonly Target[] = ["FB", "IG", "TT", "YT"];

export function draftKey(workspaceId: string): string {
  return `gm_publish_draft:${workspaceId}`;
}

/** This browser's localStorage, or null where there is none or it may not be touched. */
export function browserStore(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Worth keeping: there is some text or a finished upload. */
export function hasContent(d: Pick<PublishDraft, "caption" | "media">): boolean {
  return !!d.caption.trim() || !!d.media;
}

/** The workspace's draft, or null when there is none, it is too old, or it is not one of ours. */
export function readDraft(store: Store | null, workspaceId: string, now: number = Date.now()): PublishDraft | null {
  try {
    const raw = store?.getItem(draftKey(workspaceId));
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<PublishDraft>;
    if (typeof d.savedAt !== "number" || now - d.savedAt > DRAFT_MAX_AGE_MS) return null;
    if (typeof d.caption !== "string" || typeof d.productId !== "string" || typeof d.runAtLocal !== "string") return null;
    if (d.mode !== "now" && d.mode !== "later") return null;
    if (!Array.isArray(d.targets) || !d.targets.every((x) => TARGETS.includes(x))) return null;
    // Only media this workspace uploaded to our own Blob store, so a stale or tampered entry cannot be published.
    const clean = (m: DraftMedia | undefined | null): DraftMedia | null | undefined => {
      if (!m) return null;
      if (typeof m.url !== "string" || !isOwnBlobUrl(m.url, workspaceId)) return undefined;
      if (typeof m.pathname !== "string" || !m.pathname.startsWith(`merchant/${workspaceId}/`)) return undefined;
      if (m.type !== "IMAGE" && m.type !== "VIDEO") return undefined;
      return { url: m.url, pathname: m.pathname, type: m.type, ...(typeof m.durationSec === "number" ? { durationSec: m.durationSec } : {}) };
    };
    let media: PublishDraft["media"] = null;
    if (d.media) {
      const c = clean(d.media);
      if (!c) return null;
      media = c;
    }
    let mediaList: DraftMedia[] | undefined;
    if (d.mediaList !== undefined) {
      // A list that is not a whole, valid list of 2 to 10 files makes the draft unusable, like a bad single file does.
      if (!Array.isArray(d.mediaList) || d.mediaList.length < 2 || d.mediaList.length > CAROUSEL_MAX) return null;
      const items = d.mediaList.map(clean);
      if (items.some((x) => !x)) return null;
      mediaList = items as DraftMedia[];
      media = mediaList[0];
    }
    const accounts: NonNullable<PublishDraft["accounts"]> = {};
    for (const tg of TARGETS) {
      const ids: unknown = d.accounts?.[tg];
      if (Array.isArray(ids) && ids.every((x) => typeof x === "string")) accounts[tg] = ids;
    }
    const y = d.youtube;
    const text = (v: unknown) => (typeof v === "string" ? v : null);
    const youtube =
      y && typeof y === "object"
        ? { title: text(y.title), description: text(y.description), privacy: YT_PRIVACY.find((x) => x === y.privacy) ?? null, madeForKids: typeof y.madeForKids === "boolean" ? y.madeForKids : null }
        : null;
    const draft: PublishDraft = {
      caption: d.caption,
      media,
      ...(mediaList ? { mediaList } : {}),
      targets: d.targets,
      productId: d.productId,
      mode: d.mode,
      runAtLocal: d.runAtLocal,
      ...(d.surface === "STORY" ? { surface: "STORY" as const } : {}),
      ...(Object.keys(accounts).length ? { accounts } : {}),
      ...(youtube ? { youtube } : {}),
      savedAt: d.savedAt,
    };
    return hasContent(draft) ? draft : null;
  } catch {
    return null;
  }
}

/** Keep the draft, or forget it when there is nothing left worth keeping. */
export function writeDraft(store: Store | null, workspaceId: string, d: PublishDraft): void {
  try {
    if (hasContent(d)) store?.setItem(draftKey(workspaceId), JSON.stringify(d));
    else store?.removeItem(draftKey(workspaceId));
  } catch {
    // Full or blocked storage: the composer still works, it just won't remember.
  }
}

export function clearDraft(store: Store | null, workspaceId: string): void {
  try {
    store?.removeItem(draftKey(workspaceId));
  } catch {
    // Nothing to do.
  }
}
