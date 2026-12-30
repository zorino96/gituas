import { Suspense } from "react";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { MessageCircle, MessagesSquare, Phone, SquarePlus } from "lucide-react";

import { currentWorkspace, loadConnections, loadConversations, loadInsights, loadPosts, requireWorkspace } from "./data";
import { dict, getLang } from "@/lib/i18n";
import { can, canUseAssistant } from "@/lib/workspace/roles";
import { commentState, countStates, followUp } from "@/lib/merchant/state";
import { COMMENTS_MORE_WORDS } from "@/lib/i18n/comments-more-words";
import { ago } from "./format";
import { promoUntil } from "@/lib/billing/promo";
import { db } from "@/lib/db";
import { profileEnabled } from "@/lib/shop/profile";
import { chatEnabled, chatOnly } from "@/lib/chat/enabled";
import { opensOnChat } from "./face";
import { RememberFace } from "./remember-face";
import { opensOnAiApp } from "@/lib/workspace/ai-app-landing";
import { AiAppNote, aiAppNoteFor } from "./ai-app-note-server";
import { loadChatConnections } from "./assistant/chat-connections";
import { BotStart } from "./assistant/bot-start";
import { ConnectFirst } from "./assistant/connect-first";
import { botOffOf } from "@/lib/shop/bot-start";
import { connectFirstMode } from "@/lib/chat/connect-first";
import { TodayBadCod } from "./today-bad-cod";
import { TodayCoach } from "./today-coach";
import { TodayPush } from "./today-push";
import { TodaySilent } from "./today-silent";
import { TrialNote } from "./trial-note";
import { TodayTelegram } from "./telegram/today-tile";
import { telegramEnabledFor } from "@/lib/telegram/flag";

export const maxDuration = 60;

export default async function TodayPage({ searchParams }: { searchParams: Promise<{ ui?: string | string[] }> }) {
  const t = dict(await getLang());
  const ws = await requireWorkspace();
  const query = await searchParams;
  const { ui } = query;
  // A new shop that has not used the chat, the bot, products or orders starts on "Your AI app"; every other one keeps its first screen.
  if (await opensOnAiApp(ws, query)) redirect("/app/mcp");
  // The app opens on the face the person last used: the chat, when they were in it. The classic "Today" link carries ?ui=classic,
  // which always gets out of the chat (and writes the choice down); a switched-off chat never takes anyone anywhere.
  if (opensOnChat({ merchant: ws.kind === "MERCHANT", canConfigure: canUseAssistant(ws.role), chatOn: chatEnabled(), chatOnly: chatOnly(), cookie: (await cookies()).get("gm_ui")?.value, ui })) redirect("/app/assistant");
  const conns = await loadConnections(ws.id);
  const anyConnected = conns.META_FACEBOOK.connected || conns.META_INSTAGRAM.connected;
  // A new owner with nothing connected sees "Connect your page first" at the very top (it goes away with the first connection).
  const firstConns = ws.kind === "MERCHANT" && can(ws.role, "configure") ? await loadChatConnections(ws.id, conns).catch(() => null) : null;
  const botOff = ws.kind === "MERCHANT" && can(ws.role, "configure") ? await botOffOf(ws.id) : null;
  const connectFirst = firstConns && connectFirstMode(firstConns) ? firstConns : null;

  const [{ posts, errors: postErrors, coverage }, { conversations }, insights, promo] = await Promise.all([
    // The same newest posts the Comments screen reads; what is not read in time is counted, never shown as "none".
    loadPosts(ws.id, conns, 25, { deadline: Date.now() + 20_000, maxPerPost: 200 }),
    loadConversations(ws.id, conns),
    loadInsights(ws.id, conns),
    ws.kind === "MERCHANT" ? promoUntil(ws.id).catch(() => null) : null,
  ]);
  const lang = await getLang();
  // The setup interview: offered while a connected store has not finished it (only when it is switched on).
  const needsSetup =
    profileEnabled() && ws.kind === "MERCHANT" && can(ws.role, "configure") && anyConnected
      ? await db.store
          .findMany({ where: { tenantId: ws.id }, select: { profile: { select: { interview: true } } } })
          .then((rows) => rows.length > 0 && rows.some((r) => !(r.profile?.interview as { doneAt?: string } | undefined)?.doneAt))
          .catch(() => false)
      : false;
  // One quiet card about AI apps, and never beside another card that asks for something.
  const aiNote = connectFirst || botOff || needsSetup || !anyConnected ? null : await aiAppNoteFor(ws);

  const counts = countStates(posts);
  const waitingConvs = conversations.filter(
    (c) => c.withinWindow && c.messages.length > 0 && !c.messages[c.messages.length - 1].fromUs,
  );
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const postsThisWeek = posts.filter((p) => (p.createdAt ?? "") >= weekAgo).length;
  const read = Object.values(coverage ?? {});
  // The oldest post read is still of this week and there are older ones: the count is "at least".
  const moreThisWeek = read.some((c) => c.next && Date.parse(c.oldest ?? "") >= Date.parse(weekAgo));
  const notAllRead = postErrors.length > 0 || read.some((c) => c.unread > 0);
  const moreWords = COMMENTS_MORE_WORDS[lang];
  const unanswered = posts
    .flatMap((p) => p.comments.filter((c) => commentState(c) === "unanswered").map((c) => ({ c: followUp(c) ?? c, p })))
    .sort((a, b) => (b.c.createdAt ?? "").localeCompare(a.c.createdAt ?? ""))
    .slice(0, 5);

  return (
    <div>
      {(Array.isArray(ui) ? ui[0] : ui) === "classic" && <RememberFace face="classic" />}
      <h2 className="gm-title kufi">{t.home.title}</h2>
      <p className="gm-sub">{t.home.sub}</p>

      {aiNote && <AiAppNote {...aiNote} />}

      {connectFirst && (
        <div style={{ marginBottom: 14 }}>
          <ConnectFirst connections={connectFirst} next="/app" />
        </div>
      )}

      {botOff && (
        <div style={{ marginBottom: 14 }}>
          {/* The posts are read above anyway; a read that failed says nothing about their age. */}
          <BotStart workspaceId={ws.id} off={botOff} newestPostAt={anyConnected && !postErrors.length ? posts[0]?.createdAt ?? null : undefined} />
        </div>
      )}

      {promo && (
        <p className="gm-note" style={{ marginBottom: 14 }}>
          {t.home.promo(promo.toLocaleDateString(lang === "en" ? "en-GB" : "ar-IQ", { day: "numeric", month: "numeric", year: "numeric", timeZone: "Asia/Baghdad" }))}
        </p>
      )}

      {/* ML-4: the Free trial of a new shop (progress, or what still works once it is over). */}
      {ws.kind === "MERCHANT" && can(ws.role, "configure") && (
        <Suspense fallback={null}>
          <TrialNote tenantId={ws.id} lang={lang} />
        </Suspense>
      )}

      {needsSetup && (
        <div className="gm-card" style={{ marginBottom: 14 }}>
          <b className="kufi">{t.setup.todayTitle}</b>
          <p className="gm-sub" style={{ margin: "4px 0 10px" }}>{t.setup.todayBody}</p>
          <Link href="/app/setup" className="gm-btn">{t.setup.todayCta}</Link>
        </div>
      )}

      {/* The growth coach (order tiles, "no order recorded", the weekly note): shop owners and admins, while BUSINESS_PROFILE_ENABLED is on. */}
      {ws.kind === "MERCHANT" && can(ws.role, "configure") && (
        <Suspense fallback={null}>
          <TodayCoach tenantId={ws.id} lang={lang} />
        </Suspense>
      )}

      {/* ML-6: open orders from a number this shop marked as refused / not collected before (shop owners and admins). */}
      {ws.kind === "MERCHANT" && can(ws.role, "engage") && (
        <Suspense fallback={null}>
          <TodayBadCod tenantId={ws.id} lang={lang} />
        </Suspense>
      )}

      {/* Why the bot is silent and what to press: a refused connection, and last week's unanswered messages. */}
      {ws.kind === "MERCHANT" && can(ws.role, "configure") && (
        <Suspense fallback={null}>
          <TodaySilent tenantId={ws.id} lang={lang} />
        </Suspense>
      )}

      {ws.kind === "MERCHANT" && waitingConvs.length > 0 && <TodayPush />}

      {!anyConnected && !connectFirst && (
        <div className="gm-card" style={{ marginBottom: 14 }}>
          <b className="kufi">{t.home.connectFirst}</b>
          <p className="gm-sub" style={{ margin: "4px 0 10px" }}>{t.home.connectHint}</p>
          <Link href="/app/settings" className="gm-btn">{t.home.connectBtn}</Link>
        </div>
      )}

      {/* TELEGRAM: "N chats need you", only while the flag is on and a bot is connected. */}
      {ws.kind === "MERCHANT" && can(ws.role, "engage") && telegramEnabledFor(ws.id) && (
        <Suspense fallback={null}>
          <TodayTelegram tenantId={ws.id} lang={lang} />
        </Suspense>
      )}

      <div className="gm-stats">
        <Link href="/app/comments" className={`gm-stat ${counts.unanswered ? "hot" : ""}`}>
          <span className="gm-stat-icon" aria-hidden="true"><MessagesSquare /></span>
          <b>{t.fmt.num(counts.unanswered)}</b>
          <span>{t.home.unansweredComments}</span>
        </Link>
        <Link href="/app/messages" className={`gm-stat ${waitingConvs.length ? "hot" : ""}`}>
          <span className="gm-stat-icon" aria-hidden="true"><MessageCircle /></span>
          <b>{t.fmt.num(waitingConvs.length)}</b>
          <span>{t.home.waitingMessages}</span>
        </Link>
        <Link href="/app/publish" className="gm-stat">
          <span className="gm-stat-icon" aria-hidden="true"><SquarePlus /></span>
          <b>{t.fmt.num(postsThisWeek)}{moreThisWeek ? "+" : ""}</b>
          <span>{t.home.postsThisWeek}</span>
        </Link>
        <Link href="/app/insights" className="gm-stat">
          <span className="gm-stat-icon" aria-hidden="true"><Phone /></span>
          <b>{t.fmt.num(insights.waTaps7d)}</b>
          <span>{t.home.whatsappTaps}</span>
        </Link>
      </div>

      <div className="gm-cols-2">
        <div>
          <p className="gm-sec">{t.home.unansweredComments}</p>
          {unanswered.length === 0 ? (
            <p className="gm-note">{!anyConnected ? t.home.appearAfterConnect : notAllRead ? moreWords.notAllRead : read.some((c) => c.next) ? moreWords.noneWaitingRead : t.home.noCommentsWaiting}</p>
          ) : (
            <div className="gm-stack">
              {unanswered.map(({ c, p }) => (
                <Link key={`${p.platform}-${c.id}`} href="/app/comments" className="gm-card" style={{ textDecoration: "none", color: "inherit" }}>
                  <div className="gm-between">
                    <span className="gm-who" dir="auto">{c.author || t.common.user}</span>
                    <span className="gm-time">{ago(c.createdAt, t)}</span>
                  </div>
                  <p className="gm-text" dir="auto">{c.text}</p>
                  <div className="gm-row" style={{ gap: 6 }}>
                    <span className={`gm-plat ${p.platform}`}>{t.platform[p.platform]}</span>
                    <span className="gm-badge warn">{t.home.waitingBadge}</span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
        <div>
          <p className="gm-sec">{t.home.waitingMessages}</p>
          {waitingConvs.length === 0 ? (
            <p className="gm-note">{t.home.noMessagesWaiting}</p>
          ) : (
            <div className="gm-stack">
              {waitingConvs.slice(0, 5).map((c) => (
                <Link key={`${c.platform}-${c.id}`} href="/app/messages" className="gm-card" style={{ textDecoration: "none", color: "inherit" }}>
                  <div className="gm-between">
                    <span className="gm-who" dir="auto">{c.participantName || t.home.customer}</span>
                    <span className="gm-time">{ago(c.updatedAt, t)}</span>
                  </div>
                  <p className="gm-text" dir="auto">{c.messages[c.messages.length - 1]?.text || t.common.mediaOrFile}</p>
                  <span className={`gm-plat ${c.platform}`}>{t.platform[c.platform]}</span>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
