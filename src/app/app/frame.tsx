"use client";

// Picks the frame around a shop page. The chat routes get the chat frame (history sidebar, slim header, composer); every other
// screen keeps the classic frame (sidebar on a wide window, header, bottom tabs) exactly as it was. The layout is a server
// component that is not rendered again when the person moves between pages, so the choice is made here, from the address.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MessageSquare, Settings } from "lucide-react";

import { useT } from "@/lib/i18n/client";
import { isChatPathFor } from "./assistant/chat-frame-model";
import { ChatFrame, type ChatApi } from "./assistant/chat-shell";
import { ModeSwitch } from "./mode-switch";
import { SideNav, Tabs } from "./nav";

export interface ChatFrameConfig {
  api: ChatApi;
  support: { url: string; display: string };
  /** CHAT_ONLY: slim sidebar with plan and sign out. */
  slim?: boolean;
}


export const isChatPath = (path: string): boolean => isChatPathFor("/app", path);

export function AppFrame({
  workspace,
  workspaceId,
  studio,
  video,
  telegram = false,
  mcp = true,
  chat,
  banner,
  switcher,
  children,
}: {
  workspace: string;
  workspaceId: string;
  studio: boolean;
  video: boolean;
  /** The Telegram entry in the menu (flag on for this workspace). */
  telegram?: boolean;
  /** "Your AI app" in the menu (off only where the server's AI-app side is off). */
  mcp?: boolean;
  /** Null while the chat is switched off: every route then uses the classic frame. */
  chat: ChatFrameConfig | null;
  /** A notice above every screen (the renewal reminder), shown in the classic frame and in the chat frame. */
  banner?: React.ReactNode;
  /** The workspace switcher (null for a person with one workspace). */
  switcher?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useT();
  const path = usePathname();

  if (chat && isChatPath(path)) {
    return (
      <ChatFrame api={chat.api} workspace={workspace} workspaceId={workspaceId} studio={studio} video={video} support={chat.support} slim={chat.slim} sideTop={switcher} mcp={mcp}>
        {banner && !path.startsWith("/app/billing") && <div style={{ margin: "10px 14px 0" }}>{banner}</div>}
        {children}
      </ChatFrame>
    );
  }

  return (
    <>
      <SideNav workspace={workspace} studio={studio} video={video} telegram={telegram} chat={!!chat} chatOnly={!!chat?.slim} mcp={mcp} />
      <div className="gm-shell">
        <header className="gm-head">
          <div>
            <h1 className="kufi">{workspace}</h1>
            <small>{t.brand}</small>
          </div>
          <div className="gm-row" style={{ flexWrap: "wrap", justifyContent: "flex-end" }}>
            {chat?.slim && (
              <Link href="/app/assistant" className="gm-btn quiet small">
                <MessageSquare size={15} aria-hidden="true" />
                {t.layout.backToChat}
              </Link>
            )}
            {!chat?.slim && <ModeSwitch />}
            <Link href="/app/settings" className="gm-btn quiet small">
              <Settings size={15} aria-hidden="true" />
              {t.layout.settings}
            </Link>
          </div>
        </header>
        {switcher && <div style={{ margin: "10px 14px 0", maxWidth: 360 }}>{switcher}</div>}
        <main className="gm-main">
          {!path.startsWith("/app/billing") && banner}
          {children}
        </main>
      </div>
      <Tabs studio={studio} video={video} telegram={telegram} chat={!!chat} chatOnly={!!chat?.slim} mcp={mcp} />
    </>
  );
}
