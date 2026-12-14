import { coachEnabled } from "@/lib/coach/enabled";
import { redirect } from "next/navigation";

import { chatEnabled } from "@/lib/chat/enabled";
import { dict, getLang } from "@/lib/i18n";
import { botOffOf } from "@/lib/shop/bot-start";
import { can, canUseAssistant } from "@/lib/workspace/roles";
import { SUPPORT_WHATSAPP_DISPLAY, supportWhatsAppUrl } from "@/lib/support";
import { requireWorkspace } from "../../data";
import { chatModelsAction, getThreadAction, setThreadModelAction } from "../chat-actions";
import { loadChatConnections, loadMediaInPlan } from "../chat-connections";
import { ChatScreen } from "../chat-screen";

export const dynamic = "force-dynamic";

/** A stored chat, opened from the history. */
export default async function ChatThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ws = await requireWorkspace(`/app/assistant/${id}`);
  const d = dict(await getLang());
  if (!canUseAssistant(ws.role)) return <p className="gm-note warn">{d.common.notAllowed}</p>;
  // With the chat switched off there is only the older assistant, at /app/assistant.
  if (!chatEnabled()) redirect("/app/assistant");

  const r = await getThreadAction({ id });
  if (!r.ok) {
    // A chat that was deleted (a link kept in the history of the browser) opens a new one instead.
    if (r.code === "not_found") redirect("/app/assistant");
    return <p className="gm-note warn">{d.chat.errors[r.code]}</p>;
  }
  // Only to know whether anything is connected (a slim "Connect your page" bar above the chat while nothing is); a failed read hides it.
  // Staff who cannot connect accounts (the connect route refuses them) are not shown the buttons.
  const connections = can(ws.role, "configure") ? await loadChatConnections(ws.id, undefined, { light: true }).catch(() => undefined) : undefined;
  const botOff = ws.kind === "MERCHANT" && can(ws.role, "configure") ? await botOffOf(ws.id) : null;
  // "New chat" keeps this screen and shows its example buttons.
  const mediaInPlan = await loadMediaInPlan(ws.id);
  return (
    <ChatScreen
      coachOn={coachEnabled()}
      mediaInPlan={mediaInPlan}
      // Another chat is another screen: nothing of the one before may stay in its state.
      key={r.thread.id}
      workspaceId={ws.id}
      thread={r.thread}
      initialMessages={r.messages}
      remaining={r.remaining}
      support={{ url: supportWhatsAppUrl(), display: SUPPORT_WHATSAPP_DISPLAY }}
      connections={connections}
      botOff={botOff}
      getThread={getThreadAction}
      models={{ load: chatModelsAction, save: setThreadModelAction }}
      // A turn of this chat still running (the page was reloaded mid-answer): the screen waits for the answer.
      busy={r.busy}
    />
  );
}
