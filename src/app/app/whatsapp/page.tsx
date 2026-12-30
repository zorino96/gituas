import { db } from "@/lib/db";
import { dict, getLang } from "@/lib/i18n";
import { can } from "@/lib/workspace/roles";
import { getNoticeSettings, recentNotices, type NoticeRow } from "@/lib/orders/notice";
import { EMPTY_SETTINGS } from "@/lib/orders/notice-rules";
import { accountFor } from "@/lib/shop/meta-client";
import { listTemplates, WA_APP_ID, WA_CONFIG_ID, WA_GRAPH, type WaTemplate } from "@/lib/whatsapp/cloud";
import { importSummary, listWaContacts } from "@/lib/whatsapp/history-import";
import { inboxMedia } from "@/lib/whatsapp/media";
import { adOfThread } from "@/lib/whatsapp/referral";
import { templateNews, type TemplateNews } from "@/lib/whatsapp/template-events";
import { mediaToken } from "@/lib/whatsapp/webhook";
import { currentWorkspace, requireWorkspace } from "../data";
import type { PhoneImportView } from "./phone-import";
import { WhatsAppClient, type WaChat, type WaLine } from "./whatsapp-client";

export const dynamic = "force-dynamic";

const DAY = 86_400_000;
/** Chats shown: the last 30 days of WhatsApp messages, 100 chats; each "older chats" step drops the 30 days and adds another 100. */
const SINCE_DAYS = 30;
const MAX_ROWS = 3000;
const MAX_CHATS = 100;
const MAX_OLDER = 50;

export default async function WhatsAppPage({ searchParams }: { searchParams: Promise<{ from?: string | string[]; back?: string | string[]; older?: string | string[] }> }) {
  const ws = await requireWorkspace();
  const t = dict(await getLang());
  // Sent here by an MCP connect link (the AI app's get_connect_link): one line telling the person to go back when done.
  const sp = await searchParams;
  const fromMcp = sp.from === "mcp";
  // From an MCP hub link: a way back to the list of platforms. Only our own hub address is accepted (no open redirect).
  const backToHub = fromMcp && typeof sp.back === "string" && /^\/mcp-link\/connect\?t=[A-Za-z0-9._-]+$/.test(sp.back) ? sp.back : null;
  if (ws.kind !== "MERCHANT") return <p className="gm-note warn">{t.wa.shopOnly}</p>;
  if (!can(ws.role, "engage")) return <p className="gm-note warn">{t.common.notAllowed}</p>;

  const store = await db.store.findFirst({
    where: { tenantId: ws.id, waPhoneNumberId: { not: null } },
    select: { id: true, tenantId: true, fbPageId: true, igUserId: true, waPhoneNumberId: true, waBusinessId: true, waDisplayPhone: true, shopLat: true, shopLng: true, shopPlace: true },
  });

  let chats: WaChat[] = [];
  let templates: WaTemplate[] | null = [];
  let news: Record<string, TemplateNews> = {};
  let verifiedName = "";
  let notices = EMPTY_SETTINGS;
  let noticeRows: NoticeRow[] = [];
  let phoneImport: PhoneImportView | null = null;
  const older = Math.min(MAX_OLDER, Math.max(0, Math.trunc(Number(sp.older) || 0)));
  let total = 0;
  if (store) {
    const since = older ? new Date(0) : new Date(Date.now() - SINCE_DAYS * DAY);
    const [rows, jobs, acc, cred] = await Promise.all([
      db.conversationMessage.findMany({
        where: { storeId: store.id, platform: "WHATSAPP", createdAt: { gt: since } },
        // The newest 3000 (put back in time order below), so a busy shop loses its oldest, not its latest.
        orderBy: { createdAt: "desc" },
        take: MAX_ROWS * (older + 1),
        select: { id: true, direction: true, content: true, audioUrl: true, authorId: true, authorName: true, createdAt: true, referral: true },
      }),
      db.outboxJob.findMany({
        where: { storeId: store.id, status: "SENT", kind: { in: ["DM_ANSWER", "DM_PHOTOS"] }, message: { platform: "WHATSAPP" }, updatedAt: { gt: since } },
        select: { id: true, kind: true, payload: true, recipientId: true, updatedAt: true },
      }),
      accountFor(store, "WHATSAPP"),
      db.oAuthCredential.findFirst({ where: { tenantId: ws.id, provider: "META_WHATSAPP", providerAccountId: store.waPhoneNumberId! }, select: { providerAccountName: true } }),
    ]);
    verifiedName = cred?.providerAccountName ?? "";

    // G-30: what the WhatsApp Business app shared. A failure here (e.g. the contact table not created yet) only hides this card.
    const [sum, contactList] = await Promise.all([importSummary(store.id).catch(() => null), listWaContacts(store.id, { limit: 50 }).catch(() => null)]);
    if (sum && contactList) phoneImport = { chats: sum.chats, contacts: sum.contacts, list: contactList.contacts.map((x) => ({ key: x.key, name: x.name, phone: x.phone, wroteToShop: x.wroteToShop })) };
    // A buyer WhatsApp gave no name for is shown under the name in the business's phone book.
    const phoneNames = new Map<string, string>();
    if (sum && sum.contacts > 0) {
      const named = await db.waContact.findMany({ where: { storeId: store.id, name: { not: null } }, select: { contactKey: true, name: true }, take: 5000 }).catch(() => []);
      for (const n of named) if (n.name) phoneNames.set(n.contactKey, n.name);
    }

    const label = (text: string): string => {
      const m = mediaToken(text);
      if (m) return [t.wa.media[m.type], m.caption].filter(Boolean).join(" · ");
      return text.startsWith("[template] ") ? `📋 ${text.slice("[template] ".length)}` : text;
    };
    const byChat = new Map<string, WaChat>();
    const chat = (id: string): WaChat => {
      let c = byChat.get(id);
      if (!c) byChat.set(id, (c = { id, name: null, lines: [], lastInboundAt: null, ad: null }));
      return c;
    };
    for (const r of rows.reverse()) {
      if (!r.authorId) continue;
      const c = chat(r.authorId);
      const inbound = r.direction === "INBOUND";
      if (inbound) {
        c.name = r.authorName ?? c.name ?? phoneNames.get(r.authorId) ?? null;
        c.lastInboundAt = r.createdAt.toISOString();
        // Rows are in time order here, so the first ad seen is the one that started the chat.
        if (!c.ad) c.ad = adOfThread([r]);
      }
      // Our own picture or video has the same shape (G-7: "[image] caption" + the stored file address), so it shows the picture too.
      const media = inboxMedia(r.content, r.audioUrl);
      c.lines.push({ id: r.id, from: inbound ? "them" : "you", text: label(r.content ?? ""), at: r.createdAt.toISOString(), ...(media ? { media } : {}) });
    }
    for (const j of jobs) {
      if (!j.recipientId) continue;
      const p = j.payload as { message?: { text?: string }; urls?: string[] };
      const text = j.kind === "DM_ANSWER" ? (p.message?.text ?? "") : `${t.wa.media.image} × ${p.urls?.length ?? 0}`;
      chat(j.recipientId).lines.push({ id: j.id, from: "bot", text, at: j.updatedAt.toISOString() });
    }
    chats = [...byChat.values()]
      .map((c) => ({ ...c, lines: c.lines.sort((a: WaLine, b: WaLine) => a.at.localeCompare(b.at)) }))
      .sort((a, b) => b.lines[b.lines.length - 1].at.localeCompare(a.lines[a.lines.length - 1].at))
      .slice(0, MAX_CHATS * (older + 1));
    // Every chat there ever was (also one only the shop wrote in, as the list shows those too), so it can say what it leaves out. Unreadable only hides that line.
    try {
      const all = await db.conversationMessage.groupBy({ by: ["authorId"], where: { storeId: store.id, platform: "WHATSAPP" } });
      total = all.filter((r) => r.authorId).length;
    } catch {
      total = 0;
    }

    if (acc && store.waBusinessId) {
      const r = await listTemplates(store.waBusinessId, acc.token);
      templates = r.ok ? r.templates : null;
      news = await templateNews(ws.id).catch(() => ({}));
      // G-27: a failure here (e.g. the notice table not created yet) only hides this card, never the screen.
      notices = (await getNoticeSettings(ws.id).catch(() => null))?.settings ?? EMPTY_SETTINGS;
      noticeRows = await recentNotices(ws.id).catch(() => []);
    } else {
      templates = null;
    }
  }

  return (
    <>
      {fromMcp ? (
        <div className="gm-narrow">
          <p className="gm-note">
            {backToHub ? t.wa.fromMcpHub : t.wa.fromMcp}
            {backToHub ? <> <a href={backToHub}>{t.wa.backToHub}</a></> : null}
          </p>
        </div>
      ) : null}
      <WhatsAppClient
        total={total}
        olderHref={older < MAX_OLDER ? `/app/whatsapp?older=${older + 1}` : null}
        connected={store ? { phone: store.waDisplayPhone ?? "", name: verifiedName } : null}
        canConfigure={can(ws.role, "configure")}
        sdk={WA_CONFIG_ID ? { appId: WA_APP_ID, configId: WA_CONFIG_ID, version: WA_GRAPH } : null}
        chats={chats}
        templates={templates}
        templateNews={news}
        workspaceId={ws.id}
        orderNotices={notices}
        recentNotices={noticeRows}
        phoneImport={phoneImport}
        shopPin={store && store.shopLat != null && store.shopLng != null ? { lat: store.shopLat, lng: store.shopLng, place: store.shopPlace ?? null } : null}
      />
    </>
  );
}
