import { notFound } from "next/navigation";

import { db } from "@/lib/db";
import { dict, getLang } from "@/lib/i18n";
import { telegramWords } from "@/lib/i18n/telegram";
import { telegramPageWords } from "@/lib/i18n/telegram-page";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { businessEnabled } from "@/lib/telegram/business-send";
import { checkBot, type BotHealth } from "@/lib/telegram/health";
import { telegramOrderNoticeState } from "@/lib/telegram/order-notice";
import { can } from "@/lib/workspace/roles";
import { requireWorkspace } from "../data";
import { BusinessCard } from "./business-card";
import { ChannelsCard } from "./channels";
import { ConnectCard } from "./connect-card";
import { Guide } from "./guide";
import { HealthStrip } from "./health-strip";
import { Inbox } from "./inbox";
import { loadTelegramThreads, type TgThread } from "./inbox-actions";
import { NoticeCard } from "./notice-card";
import { ProfileCard } from "./profile-card";
import { ShareCard } from "./share-card";

export const dynamic = "force-dynamic";

// One failing loader must not blank the page: it shows that section's error line instead.
async function safely<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch {
    return null;
  }
}

export default async function TelegramPage() {
  const ws = await requireWorkspace();
  // Flag off (or this workspace not on the canary list): the screen does not exist.
  if (!telegramEnabledFor(ws.id)) notFound();
  const lang = await getLang();
  const t = dict(lang);
  const w = telegramWords(lang);
  const p = telegramPageWords(lang);
  if (ws.kind !== "MERCHANT") return <p className="gm-note warn">{w.errors.shopOnly}</p>;
  if (!can(ws.role, "engage")) return <p className="gm-note warn">{t.common.notAllowed}</p>;

  const canConfigure = can(ws.role, "configure");
  const canPublish = can(ws.role, "publish");
  // A workspace can hold several shops: the one with the bot, else the oldest (the same shop connect would use).
  const sel = { id: true, tgBotUsername: true, tgBotId: true } as const;
  const store =
    (await db.store.findFirst({ where: { tenantId: ws.id, tgBotId: { not: null } }, select: sel })) ??
    (await db.store.findFirst({ where: { tenantId: ws.id }, orderBy: { createdAt: "asc" }, select: sel }));
  const connected = store?.tgBotId ? { username: store.tgBotUsername ?? "" } : null;

  if (!store || !connected) {
    return (
      <>
        <h1>{w.title}</h1>
        {canConfigure ? <ConnectCard connected={null} /> : <p className="gm-note warn">{p.askOwner}</p>}
      </>
    );
  }

  const [health, threads, notice] = await Promise.all([
    safely<BotHealth>(() => checkBot(store.id)),
    safely<TgThread[]>(() => loadTelegramThreads(store.id)),
    canConfigure ? safely(() => telegramOrderNoticeState(ws.id)) : Promise.resolve(null),
  ]);
  const failed = <p className="gm-note warn">{p.sectionFailed}</p>;

  return (
    <>
      <h1>{w.title}</h1>
      {health ? <HealthStrip state={health.state} username={connected.username} canConfigure={canConfigure} /> : failed}
      <ShareCard />
      {canConfigure && <ProfileCard />}
      {canPublish && <ChannelsCard />}
      {canConfigure && (notice?.ok ? <NoticeCard initialOn={notice.on} canConfigure /> : failed)}
      {canConfigure && businessEnabled() && <BusinessCard />}
      {threads ? <Inbox storeId={store.id} threads={threads} /> : failed}
      {canConfigure ? <ConnectCard connected={connected} /> : <Guide part="all" username={connected.username} open={false} />}
    </>
  );
}
