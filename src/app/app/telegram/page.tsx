import { notFound } from "next/navigation";

import { db } from "@/lib/db";
import { dict, getLang } from "@/lib/i18n";
import { telegramWords } from "@/lib/i18n/telegram";
import { telegramEnabledFor } from "@/lib/telegram/flag";
import { can } from "@/lib/workspace/roles";
import { requireWorkspace } from "../data";
import { ConnectCard } from "./connect-card";
import { Inbox } from "./inbox";
import { loadTelegramThreads } from "./inbox-actions";

export const dynamic = "force-dynamic";

export default async function TelegramPage() {
  const ws = await requireWorkspace();
  // Flag off (or this workspace not on the canary list): the screen does not exist.
  if (!telegramEnabledFor(ws.id)) notFound();
  const lang = await getLang();
  const t = dict(lang);
  const w = telegramWords(lang);
  if (ws.kind !== "MERCHANT") return <p className="gm-note warn">{w.errors.shopOnly}</p>;
  if (!can(ws.role, "engage")) return <p className="gm-note warn">{t.common.notAllowed}</p>;

  const store = await db.store.findFirst({ where: { tenantId: ws.id }, select: { id: true, tgBotUsername: true, tgBotId: true } });
  const connected = store?.tgBotId ? { username: store.tgBotUsername ?? "" } : null;
  const threads = store && connected ? await loadTelegramThreads(store.id) : [];

  return (
    <>
      <h1>{w.title}</h1>
      <ConnectCard connected={connected} />
      {store && connected && (
        <>
          {connected.username && (
            <p className="gm-note">
              <a href={`https://t.me/${connected.username}`} target="_blank" rel="noopener noreferrer">
                https://t.me/{connected.username}
              </a>
            </p>
          )}
          <Inbox storeId={store.id} threads={threads} />
        </>
      )}
    </>
  );
}
