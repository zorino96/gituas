"use server";

import { put } from "@/lib/storage";
import { revalidatePath } from "next/cache";
import sharp from "sharp";

import { createImage, ImageError, imageEnabled, type ReferencePicture } from "@/lib/ai/image";
import { buildEditPrompt, nearestRatio, type EditText } from "@/lib/ai/picture-edit";
import { reviewIdea, ReviewFailed } from "@/lib/ai/review-idea";
import { recordCostUsd } from "@/lib/ai/meter";
import { chargeRender, refundRender, rendersLeft } from "@/lib/ai/render-spend";
import { claimSlot, IMAGE_SLOTS, NO_DAY_CAP, refundSlot, slotsUsed } from "@/lib/ai/slots";
import { db } from "@/lib/db";
import { dict, getLang } from "@/lib/i18n";
import { isOwnBlobUrl } from "@/lib/merchant/caption";
import { can } from "@/lib/workspace/roles";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { currentWorkspace } from "@/app/app/data";

export type AiImageResult =
  | {
      ok: true;
      media: { url: string; pathname: string; type: "IMAGE" };
      /** What the image model was asked, so the owner can see it. */
      prompt: string;
      /** Whether Gituas reviewed the idea first (false: it went exactly as written). */
      reviewed: boolean;
      summary: string;
    }
  | { ok: false; error: string };

/** The publish page's own limit is 60 s (maxDuration); the action leaves a margin for storing the picture. */
const DEADLINE_MS = 56_000;
const MAX_REF_BYTES = 12 * 1024 * 1024;
const MAX_REFS = 4;

/** The response body, or null as soon as it is (or says it is) bigger than `max` bytes: the size is checked while reading. */
async function readCapped(res: Response, max: number): Promise<Buffer | null> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!res.body) return null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** A reference picture: fetched from the workspace's own storage, made upright and no bigger than `side` px (1536; an edit's source 2048, so small text stays readable), as JPEG. */
async function loadReference(url: string, side = 1536): Promise<ReferencePicture | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const bytes = await readCapped(res, MAX_REF_BYTES);
    if (!bytes) return null;
    const jpeg = await sharp(bytes, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: side, height: side, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer();
    return { bytes: jpeg, mime: "image/jpeg" };
  } catch {
    return null;
  }
}

/**
 * Makes one picture with the AI for the post being written, from the owner's idea, the product's own
 * photo and up to three reference pictures. The picture is stored in the workspace's own folder as a
 * JPEG (Instagram takes nothing else) and handed back as the post's media.
 */
export async function generateAiImageAction(input: {
  idea: string;
  productId: string | null;
  refUrls: string[];
  shape: "square" | "portrait";
  /** Let Gituas review and improve the idea first (default: yes). Off: the words go to the image model as typed. */
  review?: boolean;
  /** The picture maker the person chose in the chat (only an offered one is used: image.ts). */
  model?: string;
}): Promise<AiImageResult> {
  const started = Date.now();
  const lang = await getLang();
  const [ws, t] = [await currentWorkspace(), dict(lang)];
  const e = t.publish.ai.errors;
  if (!ws) return { ok: false, error: e.signIn };
  if (ws.kind !== "MERCHANT" || !can(ws.role, "publish")) return { ok: false, error: e.notAllowed };
  if (!imageEnabled()) return { ok: false, error: e.off };
  const idea = typeof input.idea === "string" ? input.idea.trim() : "";
  if (idea.length < 3) return { ok: false, error: e.idea };

  const limits = await limitsOf(ws.id);
  if (limits.images <= 0) return { ok: false, error: e.paid };
  // Before any picture is downloaded or decoded: a used-up month answers straight away (there is no per-day count).
  const used = await slotsUsed(ws.id, IMAGE_SLOTS);
  if (used.month >= limits.images) return { ok: false, error: e.limit };
  // On a paid AI plan there is no count: a credit that does not cover a picture answers here, before the idea's review is paid for.
  if (await creditIsOut(ws.id, limits)) return { ok: false, error: e.limitCredit };

  const product = input.productId
    ? await db.product.findFirst({ where: { id: input.productId, store: { tenantId: ws.id }, active: true }, select: { name: true, description: true, photos: true, storeId: true } })
    : null;

  // The references: the product's own first photo, then what the owner uploaded for this picture.
  const urls: string[] = [];
  const firstPhoto = product?.photos.find((u) => isOwnBlobUrl(u, ws.id));
  if (firstPhoto) urls.push(firstPhoto);
  for (const u of Array.isArray(input.refUrls) ? input.refUrls : []) {
    if (typeof u === "string" && isOwnBlobUrl(u, ws.id) && !urls.includes(u)) urls.push(u);
    if (urls.length >= MAX_REFS) break;
  }
  const loaded = (await Promise.all(urls.map((u) => loadReference(u)))).filter((r): r is ReferencePicture => !!r);
  if (urls.length > 0 && loaded.length === 0) return { ok: false, error: e.refs };

  // The review comes before a place is taken: if it cannot be done the owner loses nothing, and chooses.
  const shape = input.shape === "portrait" ? "portrait" : "square";
  let prompt = idea;
  let reviewed = false;
  let summary = "";
  if (input.review !== false) {
    try {
      const storeId = product?.storeId ?? (await db.store.findFirst({ where: { tenantId: ws.id }, orderBy: { createdAt: "asc" }, select: { id: true } }).catch(() => null))?.id ?? null;
      const r = await reviewIdea({ tenantId: ws.id, storeId, productId: input.productId, idea, kind: "image", lang, refCount: loaded.length, shape });
      prompt = r.text;
      summary = r.summary;
      reviewed = !r.kept;
    } catch (err) {
      if (err instanceof ReviewFailed) return { ok: false, error: e.reviewFailed };
      throw err;
    }
  }

  const media = await billedPicture(ws.id, limits, started, e, async (left) => {
    const png = await createImage({ prompt, shape, refs: loaded, tenantId: ws.id, ...(input.model ? { model: input.model } : {}) }, Math.min(45_000, left));
    // Instagram's feed takes 4:5 at the tallest: the tall picture is made 2:3 and cropped from the middle.
    const shaped = input.shape === "portrait" ? sharp(png).resize(1024, 1280, { fit: "cover", position: "centre" }) : sharp(png);
    return storePicture(ws.id, `ai-${Date.now()}.jpg`, await shaped.jpeg({ quality: 90 }).toBuffer());
  });
  if (!media.ok) return media;
  return { ok: true, media: media.value, prompt, reviewed, summary };
}

type PictureErrors = ReturnType<typeof dict>["publish"]["ai"]["errors"];

/** The picture stored in the workspace's own folder and the composer's "left" numbers asked to be read again. */
async function storePicture(tenantId: string, name: string, jpeg: Buffer): Promise<{ url: string; pathname: string; type: "IMAGE" }> {
  const blob = await put(`merchant/${tenantId}/${name}`, jpeg, { access: "public", contentType: "image/jpeg", addRandomSuffix: false, allowOverwrite: false });
  try {
    revalidatePath("/app/publish");
  } catch {
    /* outside a request (tests) */
  }
  return { url: blob.url, pathname: blob.pathname, type: "IMAGE" };
}

/** Whether a paid AI plan's credit no longer covers one picture. A failed read says no: the charge itself decides then. */
async function creditIsOut(tenantId: string, limits: { byCredit?: true }): Promise<boolean> {
  return !!limits.byCredit && (await rendersLeft(tenantId, "image").catch(() => null)) === 0;
}

/**
 * The one place a picture takes a slot of the month and its AI credit (a new picture and an edit of one count exactly the same): the slot
 * is taken before the money is spent, and `work` runs with what is left of the minute.
 * Once the request has gone to the picture maker the picture may be paid for even when it never reaches us (a timeout, a failure after the
 * answer), so the place only goes back when nothing can have been billed: the request was never sent, or the maker refused it outright
 * (busy, refused, not configured). An answer in words instead of a picture is billed (ImageError.billedUsd, a small part of a picture's
 * price): the owner gets the picture's credit back and that cost is booked, and the place stays taken, so that asking again and again ends.
 */
async function billedPicture<T>(tenantId: string, limits: { images: number; byCredit?: true }, started: number, e: PictureErrors, work: (left: number) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  const slot = await claimSlot(tenantId, IMAGE_SLOTS, { month: limits.images, day: NO_DAY_CAP });
  if (!slot.ok) return { ok: false, error: e.limit };
  // On a paid AI plan the picture comes out of the AI credit (allowance first, then the top-up balance); other workspaces are not
  // charged. A charge that could not be made lets the picture through where a count still bounds it; with no count (byCredit) the
  // credit is the only bound, so there nothing is made unpaid: "not charged" is a refusal too (the plan could not be read).
  const charge = await chargeRender(tenantId, "image").catch(() => (limits.byCredit ? ({ ok: false } as const) : ({ ok: true, charged: false } as const)));
  if (!charge.ok || (limits.byCredit && !charge.charged)) {
    await refundSlot(tenantId, IMAGE_SLOTS, slot).catch(() => undefined);
    return { ok: false, error: e.limitCredit };
  }
  let sent = false;
  try {
    // The page has a minute in all: the picture gets what is left of it (and is not started with too little).
    const left = DEADLINE_MS - (Date.now() - started);
    if (left < 15_000) throw new ImageError("timeout");
    sent = true;
    return { ok: true, value: await work(left) };
  } catch (err) {
    const billedUsd = err instanceof ImageError ? err.billedUsd : undefined;
    const unbilled = !billedUsd && (!sent || (err instanceof ImageError && (err.kind === "busy" || err.kind === "refused" || err.kind === "config")));
    if (unbilled) await refundSlot(tenantId, IMAGE_SLOTS, slot).catch(() => undefined);
    if ((unbilled || billedUsd) && charge.charged) await refundRender(tenantId, "image").catch(() => undefined);
    if (billedUsd) await recordCostUsd({ scope: tenantId }, billedUsd, { openrouter: true }).catch(() => undefined);
    if (err instanceof ImageError) {
      const byKind = { busy: e.busy, refused: e.refused, config: e.off, failed: e.failed, timeout: e.timeout } as const;
      return { ok: false, error: byKind[err.kind] };
    }
    console.error("[ai-image] failed:", err instanceof Error ? err.message.slice(0, 160) : "unknown error");
    return { ok: false, error: e.failed };
  }
}

export type AiEditResult = { ok: true; media: { url: string; pathname: string; type: "IMAGE" }; prompt: string } | { ok: false; error: string };

/**
 * Edits one picture of the workspace with the AI (the chat's edit_picture): the source picture plus the owner's instruction go to the picture
 * maker as an EDIT (change only what is asked, keep everything else), at the source's own proportions, with any new words given exactly.
 * It counts as one AI picture of the plan (same slot, same credit, same refunds as a new picture). Stored as a JPEG in the workspace's folder.
 */
export async function editAiImageAction(input: {
  instruction: string;
  /** The picture to change (an address in the workspace's own storage) and up to three more (a logo, a second picture). */
  sourceUrl: string;
  extraUrls?: string[];
  /** The exact words to write on the picture (Sorani, Arabic, anything), each with what it replaces when known. */
  texts?: EditText[];
  model?: string;
}): Promise<AiEditResult> {
  const started = Date.now();
  const lang = await getLang();
  const [ws, t] = [await currentWorkspace(), dict(lang)];
  const e = t.publish.ai.errors;
  if (!ws) return { ok: false, error: e.signIn };
  if (ws.kind !== "MERCHANT" || !can(ws.role, "publish")) return { ok: false, error: e.notAllowed };
  if (!imageEnabled()) return { ok: false, error: e.off };
  const instruction = typeof input.instruction === "string" ? input.instruction.trim() : "";
  if (instruction.length < 3) return { ok: false, error: e.idea };
  const limits = await limitsOf(ws.id);
  if (limits.images <= 0) return { ok: false, error: e.paid };
  const used = await slotsUsed(ws.id, IMAGE_SLOTS);
  if (used.month >= limits.images) return { ok: false, error: e.limit };
  if (await creditIsOut(ws.id, limits)) return { ok: false, error: e.limitCredit };

  // Only pictures of the workspace's own folder are read; the source is the first and is kept big (2048 px) so small writing, as on a map, stays readable.
  const own = (u: unknown): u is string => typeof u === "string" && isOwnBlobUrl(u, ws.id);
  if (!own(input.sourceUrl)) return { ok: false, error: e.refs };
  const extras = (Array.isArray(input.extraUrls) ? input.extraUrls : []).filter(own).filter((u) => u !== input.sourceUrl).slice(0, MAX_REFS - 1);
  const [source, ...more] = await Promise.all([loadReference(input.sourceUrl, 2048), ...extras.map((u) => loadReference(u))]);
  if (!source) return { ok: false, error: e.refs };
  const loaded = [source, ...more.filter((r): r is ReferencePicture => !!r)];
  const meta = await sharp(source.bytes).metadata().catch(() => null);
  const ratio = nearestRatio(meta?.width ?? 0, meta?.height ?? 0);
  const prompt = buildEditPrompt({ instruction, texts: input.texts, extra: loaded.length - 1 });

  const media = await billedPicture(ws.id, limits, started, e, async (left) => {
    const png = await createImage({ prompt, shape: "square", refs: loaded, tenantId: ws.id, edit: { ratio }, ...(input.model ? { model: input.model } : {}) }, Math.min(45_000, left));
    // No crop: the edit keeps the source's own shape; only a very big answer is brought down to 2048 px.
    const jpeg = await sharp(png).resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();
    return storePicture(ws.id, `ai-edit-${Date.now()}.jpg`, jpeg);
  });
  if (!media.ok) return media;
  return { ok: true, media: media.value, prompt };
}
