import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { adVideoEnabled } from "@/lib/advideo/enabled";
import { workspaceVideos } from "@/lib/advideo/limits";
import { listRefs } from "@/lib/advideo/refs";
import { imageEnabled } from "@/lib/ai/image";
import { imagesLeft } from "@/lib/ai/image-left";
import { limitsOf } from "@/lib/shop/tenant-plans";
import { isOwnPathname } from "@/lib/merchant/caption";
import type { AutoDraft, StoredDraft } from "@/lib/shop/autopilot";
import { uploadRuleFor } from "@/lib/upload-rules";
import { dict, getLang } from "@/lib/i18n";
import { isOutsideShop } from "@/lib/workspace/outside";
import { can } from "@/lib/workspace/roles";
import { isSoon } from "@/lib/platform/coming-soon";
import { listChannels } from "@/lib/telegram/channels";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { loadAccountLists, loadConnections, requireWorkspace } from "../data";
import type { AiMediaConfig, AiRefView } from "./ai-media-panel";
import { PublishClient } from "./publish-client";
import type { TgChannelView } from "./telegram-section";
import { listScheduled } from "./schedule-actions";

// Instagram video containers are polled for up to ~45 s before publishing.
export const maxDuration = 60;

export default async function PublishPage({ searchParams }: { searchParams: Promise<{ to?: string; studio?: string; auto?: string }> }) {
  const t = dict(await getLang());
  const ws = await requireWorkspace();
  if (!can(ws.role, "publish")) {
    return (
      <p className="gm-note">
        {t.publish.notAllowed}
      </p>
    );
  }
  const { to, studio: studioId, auto } = await searchParams;
  // "?to=TT" or "?to=YT": open with only that platform on (the videos list's one-click links).
  const tgOn = telegramEnabledFor(ws.id);
  // "?to=TG" is read only where Telegram is on; elsewhere it is ignored like any unknown value.
  const targets = (typeof to === "string" ? to.split(",") : []).filter((x): x is "TT" | "YT" | "FB" | "IG" | "TG" => ["TT", "YT", "FB", "IG", ...(tgOn ? ["TG"] : [])].includes(x));
  const [outside, lists, conns, products, scheduled, studio] = await Promise.all([
    isOutsideShop(ws.id),
    loadAccountLists(ws.id),
    loadConnections(ws.id),

    db.product.findMany({ where: { active: true, store: { tenantId: ws.id } }, select: { id: true, name: true, storeId: true }, orderBy: { updatedAt: "desc" } }),
    listScheduled({ failures: true }),
    // A finished Studio ad (src/app/app/studio), posted with its product so replies know what it sells.
    typeof studioId === "string"
      ? db.studioAsset.findFirst({ where: { id: studioId, tenantId: ws.id, status: "DONE", finalUrl: { not: null } }, select: { finalUrl: true, finalPath: true, headline: true, productId: true } })
      : null,
  ]);
  // The shop autopilot's last prepared post (src/lib/shop/autopilot.ts), for the one tap to TikTok / YouTube.
  const autoDraft = auto && !studio
    ? ((await db.store.findFirst({ where: { tenantId: ws.id, autoDraft: { not: Prisma.DbNull } }, orderBy: { autoLastAt: "desc" }, select: { autoDraft: true } }))?.autoDraft as AutoDraft | undefined)
    : undefined;
  // After a turn that reached only part of its platforms, only the missed ones are ticked: publishing again never repeats the others.
  const missed = [...new Set((autoDraft as StoredDraft | undefined)?.failed?.map((f) => f.target) ?? [])];
  const autoTargets = targets.length ? targets : missed;
  const fromAuto = autoDraft?.media && isOwnPathname(autoDraft.media.pathname, ws.id)
    ? {
        caption: autoDraft.caption,
        media: autoDraft.media,
        ...(products.some((x) => x.id === autoDraft.productId) ? { productId: autoDraft.productId } : {}),
        ...(autoTargets.length ? { targets: autoTargets } : {}),
      }
    : undefined;
  const fromStudio = studio?.finalUrl && studio.finalPath
    ? {
        caption: studio.headline,
        media: { url: studio.finalUrl, pathname: studio.finalPath, type: "IMAGE" as const },
        ...(studio.productId && products.some((x) => x.id === studio.productId) ? { productId: studio.productId } : {}),
        ...(targets.length ? { targets } : {}),
      }
    : undefined;

  // A workspace that pays nothing may upload far less than the 1 GB the screen names: it is told its own limit.
  const max = await uploadRuleFor(ws, `merchant/${ws.id}/x.mp4`, { count: false, direct: true }).then((r) => r.max, () => undefined);
  const freeMaxMb = max && max < 1024 * 1024 * 1024 ? Math.floor(max / (1024 * 1024)) : undefined;

  // Telegram channels of the workspace's shop (a TelegramChat row each); undefined keeps the page exactly as it was without Telegram.
  let telegramChannels: TgChannelView[] | undefined;
  if (tgOn) {
    // Fails soft (no Telegram row) if the Telegram columns are not there yet.
    const rows = await db.store
      .findFirst({ where: { tenantId: ws.id, tgBotId: { not: null } }, orderBy: { createdAt: "asc" }, select: { id: true } })
      .then((st) => (st ? listChannels(st.id) : []))
      .catch(() => []);
    telegramChannels = rows.map((c) => ({ id: c.id, name: c.title ?? (c.username ? `@${c.username}` : c.chatId), canPost: c.canPost }));
  }

  // "Create it with AI": a picture or a video, for a shop. Offered by what the plans give.
  let ai: AiMediaConfig | null = null;
  {
    const stores = await db.store.findMany({ where: { tenantId: ws.id }, orderBy: { createdAt: "asc" }, select: { id: true, fbPageId: true, igUserId: true }, take: 15 });
    // The same shop the Video page opens on: the one whose Page or Instagram account is the connected one, else the oldest.
    const connectedIds = [conns.META_FACEBOOK.accountId, conns.META_INSTAGRAM.accountId].filter((id): id is string => !!id);
    const store =
      stores.find((s) => (!!s.fbPageId && connectedIds.includes(s.fbPageId)) || (!!s.igUserId && connectedIds.includes(s.igUserId))) ?? stores[0];
    if (store) {
      const [lim, imgLeft, vids] = await Promise.all([limitsOf(ws.id), imagesLeft(ws.id), workspaceVideos(ws.id)]);
      const tier = lim.videos.PRO > 0 ? ("PRO" as const) : ("LITE" as const);
      // Each shop's saved reference files, to be seen (and taken away) in the composer: a video uses the files of its own shop.
      const refs: Record<string, AiRefView[]> = {};
      if (adVideoEnabled()) {
        await Promise.all(
          stores.map(async (s) => {
            const list = await listRefs(ws.id, s.id).catch(() => []);
            refs[s.id] = list.map((r) => ({ url: r.url, pathname: r.pathname, kind: r.kind, name: r.name, size: r.size }));
          }),
        );
      }
      ai = {
        storeId: store.id,
        productStores: Object.fromEntries(products.map((p) => [p.id, p.storeId])),
        paid: lim.images > 0 || lim.videos.LITE + lim.videos.PRO > 0,
        image: lim.images > 0 ? { on: imageEnabled(), configured: imageEnabled(), month: imgLeft.month, ...(imgLeft.byCredit ? { byCredit: true } : {}) } : null,
        video:
          adVideoEnabled() && lim.videos.LITE + lim.videos.PRO > 0
            ? {
                on: true,
                tier,
                month: vids[tier].left,
                day: Math.min(vids[tier].left, Math.max(0, vids.today.max - vids.today.used)),
                ...(vids.byCredit ? { byCredit: true } : {}),
                refs,
              }
            : null,
      };
    }
  }
  return (
    <>

      <PublishClient
        workspaceId={ws.id}
        {...(freeMaxMb ? { freeMaxMb } : {})}
        products={products.map((p) => ({ id: p.id, name: p.name }))}
        initial={fromStudio ?? fromAuto}
        ai={ai}
        ytPrivate={isSoon("youtube_public")}
        outside={outside}
        scheduled={scheduled}
        accounts={{
          FB: conns.META_FACEBOOK.connected ? (conns.META_FACEBOOK.name ?? t.publish.fbPage) : null,
          IG: conns.META_INSTAGRAM.connected ? (conns.META_INSTAGRAM.name ?? t.platform.IG) : null,
          TT: conns.TIKTOK.connected ? (conns.TIKTOK.name ?? t.platform.TT) : null,
          YT: conns.YOUTUBE.connected ? (conns.YOUTUBE.name ?? t.platform.YT) : null,
          TG: telegramChannels?.some((c) => c.canPost) ? telegramChannels.filter((c) => c.canPost).map((c) => c.name).join(t.fmt.listSep) : null,
        }}
        accountLists={{ FB: lists.META_FACEBOOK, IG: lists.META_INSTAGRAM, TT: lists.TIKTOK, YT: lists.YOUTUBE, TG: [] }}
        {...(telegramChannels ? { telegramChannels } : {})}
      />
    </>
  );
}
