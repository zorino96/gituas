import { coachEnabled } from "@/lib/coach/enabled";

import { chatEnabled } from "@/lib/chat/enabled";
import { dict, getLang } from "@/lib/i18n";
import { connectGaps } from "@/lib/oauth/gaps";
import { botOffOf } from "@/lib/shop/bot-start";
import { can, canUseAssistant } from "@/lib/workspace/roles";
import { SUPPORT_WHATSAPP_DISPLAY, supportWhatsAppUrl } from "@/lib/support";
import { requireWorkspace } from "../data";
import { AssistantClient } from "./assistant-client";
import { chatModelsAction, getChatStateAction, getThreadAction, setThreadModelAction } from "./chat-actions";
import { loadChatConnections, loadMediaInPlan } from "./chat-connections";
import { ChatScreen } from "./chat-screen";
import { AiAppNote, aiAppNoteFor } from "../ai-app-note-server";
import { GapNotes } from "@/app/connect/gap-notes";

export const dynamic = "force-dynamic";

/** A new chat. (A stored chat is /app/assistant/[id].) With CHAT_ENABLED=0 this is the older assistant screen, as it was. */
export default async function AssistantPage({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string }> }) {
  const ws = await requireWorkspace();
  const lang = await getLang();
  const d = dict(lang);
  // It looks at billing and automation settings: only people who can open those may use it.
  if (!canUseAssistant(ws.role)) return <p className="gm-note warn">{d.common.notAllowed}</p>;
  const [allConnections, sp] = await Promise.all([loadChatConnections(ws.id), searchParams]);
  // Staff who cannot connect accounts (the connect route refuses them) are not shown connect buttons in the new chat.
  const connections = can(ws.role, "configure") ? allConnections : undefined;
  const botOff = ws.kind === "MERCHANT" && can(ws.role, "configure") ? await botOffOf(ws.id) : null;
  // A permission left off or notifications Meta did not switch on: said where the person lands after connecting.
  const gaps = can(ws.role, "configure") ? await connectGaps(ws.id) : [];
  // Draws nothing when there is nothing to say.
  const gapNotes = <GapNotes gaps={gaps} lang={lang} next="/app/assistant" />;
  const support = { url: supportWhatsAppUrl(), display: SUPPORT_WHATSAPP_DISPLAY };
  // The first Facebook or Instagram connection of a shop with no store yet goes on to the setup interview (when it is switched on),
  // the way the Connect buttons in Settings do (connections.setupFirst); the WhatsApp number is there so a first screen with
  // nothing connected can show the "Connect your page first" step (connections.whatsapp).

  if (!chatEnabled()) {
    const t = d.assistant;
    return (
      <div>
        <h2 className="gm-title kufi">{t.title}</h2>
        <p className="gm-sub">{t.sub}</p>
        {gapNotes}
        <AssistantClient workspaceId={ws.id} support={support} connections={allConnections} justConnected={!!sp.connected} />
      </div>
    );
  }

  // The turns left are only a line under the box: if they cannot be read the chat still opens.
  const [state, mediaInPlan, aiNote] = await Promise.all([getChatStateAction().catch(() => null), loadMediaInPlan(ws.id), botOff ? null : aiAppNoteFor(ws)]);
  return (
    <ChatScreen
      coachOn={coachEnabled()}
      mediaInPlan={mediaInPlan}
      workspaceId={ws.id}
      thread={null}
      initialMessages={[]}
      remaining={state?.ok ? state.remaining : null}
      support={support}
      connections={connections}
      botOff={botOff}
      note={aiNote ? <AiAppNote {...aiNote} /> : undefined}
      gapNotes={gapNotes}
      justConnected={!!sp.connected}
      connectError={typeof sp.error === "string" ? sp.error : undefined}
      getThread={getThreadAction}
      models={{ load: chatModelsAction, save: setThreadModelAction }}
    />
  );
}
