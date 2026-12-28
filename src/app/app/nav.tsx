"use client";

import { useEffect, useState } from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Bot,
  CalendarClock,
  Clapperboard,
  Ellipsis,
  History,
  Home,
  LifeBuoy,
  MessageCircle,
  MessagesSquare,
  Package,
  Phone,
  Plug,
  Send,
  Settings,
  ShoppingBag,
  Sparkles,
  SquarePen,
  SquarePlus,
  Target,
  X,
  type LucideIcon,
} from "lucide-react";

import { useLang, useT } from "@/lib/i18n/client";
import { telegramWords } from "@/lib/i18n/telegram";
import { aiAppWords } from "@/lib/i18n/ai-app-words";
import { useOwnerType } from "./owner-type-context";
import { useRole } from "./role-context";
import { sectionAllowed } from "@/lib/workspace/team-ui";
import { classicHref } from "./face";


type Group = "main" | "inbox" | "create" | "automate" | "grow";

export interface Section {
  href: string;
  label: string;
  Icon: LucideIcon;
  group: Group;
  /** Shown in the phone's bottom bar; the rest wait behind "More". */
  primary: boolean;
  active: boolean;
}

const base = "/app";

/**
 * The sections, in order, each marked active when the current path is inside it. `chat`: the chat is on, so the entry that opens
 * /app/assistant is "New chat" (the chat's own frame, with its history, takes over from there). `mcp`: "Your AI app" leads the list.
 */
export function useSections(studio: boolean, video: boolean, chat = false, telegram = false, mcp = true): Section[] {
  const path = usePathname();
  const t = useT();
  const lang = useLang();
  // A creator does not sell: no Orders, no Products, no product autopilot in the menu (the pages are still there by address).
  const creator = useOwnerType() === "creator";
  const role = useRole();
  const s = (href: string, label: string, Icon: LucideIcon, group: Group, primary = false) => ({ href, label, Icon, group, primary });
  const tabs = [
    ...(mcp ? [s(`${base}/mcp`, aiAppWords(lang).nav, Plug, "main", true)] : []),
    // The phone bar holds four: with "Your AI app" in it, a seller's Today waits behind "More" (a creator has no Orders, so it stays).
    s(base, t.nav.today, Home, "main", !mcp || creator),
    chat ? s(`${base}/assistant`, t.chat.newChat, SquarePen, "main") : s(`${base}/assistant`, t.nav.assistant, LifeBuoy, "main"),
    ...(chat ? [s(`${base}/assistant/history`, t.chat.historyNav, History, "main")] : []),
    s(`${base}/comments`, t.nav.comments, MessagesSquare, "inbox", true),
    s(`${base}/messages`, t.nav.messages, MessageCircle, "inbox", true),
    ...(creator ? [] : [s(`${base}/orders`, t.nav.orders, Package, "inbox", true)]),
    s(`${base}/whatsapp`, t.wa.nav, Phone, "inbox"),
    ...(telegram ? [s(`${base}/telegram`, telegramWords(lang).title, Send, "inbox")] : []),
    s(`${base}/publish`, t.nav.publish, SquarePlus, "create"),
    ...(video ? [s(`${base}/video`, t.nav.video, Clapperboard, "create")] : []),
    ...(studio ? [s(`${base}/studio`, t.studio.nav, Sparkles, "create")] : []),
    s(`${base}/automation`, t.nav.automation, Bot, "automate"),
    ...(creator ? [] : [s(`${base}/products`, t.nav.products, ShoppingBag, "automate"), s(`${base}/autopilot`, t.nav.autopilot, CalendarClock, "automate")]),
    s(`${base}/boost`, t.nav.boost, Target, "grow"),
    s(`${base}/insights`, t.nav.insights, BarChart3, "grow"),
  ];
  return tabs.filter((tab) => sectionAllowed(role, tab.href)).map((tab) => ({ ...tab, active: tab.href === base ? path === base : path.startsWith(tab.href) }));
}

/**
 * Phone bar along the bottom (hidden from 960px by CSS, where SideNav takes over): the sections
 * used every day, then "More" with everything else. Eleven tabs on a phone were unreadable.
 * `studio`: show the Studio only once it can make pictures (src/lib/studio/ready.ts).
 */
export function Tabs({ studio = false, video = false, chat = false, chatOnly = false, telegram = false, mcp = true }: { studio?: boolean; video?: boolean; chat?: boolean; chatOnly?: boolean; telegram?: boolean; mcp?: boolean }) {
  const t = useT();
  const path = usePathname();
  const sections = useSections(studio, video, chat, telegram, mcp);
  const [open, setOpen] = useState(false);
  const primary = sections.filter((s) => s.primary);
  const rest = sections.filter((s) => !s.primary);
  const settingsHref = `${base}/settings`;
  const onSettings = path.startsWith(settingsHref);
  const restActive = rest.some((s) => s.active) || onSettings;

  // Opening a section closes the sheet.
  useEffect(() => setOpen(false), [path]);

  return (
    <>
      <div className="gm-tabs">
        <nav aria-label={t.nav.label}>
          {primary.map(({ href, label, Icon, active }) => (
            <Link key={href} href={classicHref(href, chatOnly)} className="gm-tab" aria-current={active ? "page" : undefined}>
              <Icon aria-hidden="true" strokeWidth={active ? 2.2 : 1.8} />
              {label}
              <Pending />
            </Link>
          ))}
          <button type="button" className="gm-tab" aria-haspopup="dialog" aria-expanded={open} aria-current={restActive ? "page" : undefined} onClick={() => setOpen(true)}>
            <Ellipsis aria-hidden="true" strokeWidth={restActive ? 2.2 : 1.8} />
            {t.nav.more}
          </button>
        </nav>
      </div>
      {open && (
        <div className="gm-sheet-scrim" onClick={() => setOpen(false)}>
          <div className="gm-sheet" role="dialog" aria-modal="true" aria-label={t.nav.more} onClick={(e) => e.stopPropagation()}>
            <div className="gm-sheet-head">
              <b>{t.nav.more}</b>
              <button type="button" className="gm-btn quiet small" onClick={() => setOpen(false)} aria-label={t.nav.close}>
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="gm-sheet-grid">
              {[...rest, { href: settingsHref, label: t.layout.settings, Icon: Settings, active: onSettings }].map(({ href, label, Icon, active }) => (
                <Link key={href} href={href} className="gm-sheet-item" aria-current={active ? "page" : undefined}>
                  <Icon aria-hidden="true" strokeWidth={1.8} />
                  <span>{label}</span>
                  <Pending />
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Desktop sidebar (hidden under 960px by CSS): brand and shop name, the sections in groups, settings at the bottom. */
export function SideNav({ workspace, studio = false, video = false, chat = false, chatOnly = false, telegram = false, mcp = true }: { workspace: string; studio?: boolean; video?: boolean; chat?: boolean; chatOnly?: boolean; telegram?: boolean; mcp?: boolean }) {
  const t = useT();
  const path = usePathname();
  const sections = useSections(studio, video, chat, telegram, mcp);
  const settingsHref = `${base}/settings`;
  const onSettings = path.startsWith(settingsHref);
  const groups: { group: Group; label: string | null }[] = [
    { group: "main", label: null },
    { group: "inbox", label: t.nav.groups.inbox },
    { group: "create", label: t.nav.groups.create },
    { group: "automate", label: t.nav.groups.automate },
    { group: "grow", label: t.nav.groups.grow },
  ];

  return (
    <aside className="gm-side">
      <div className="gm-side-brand">
        <span className="gm-mark" aria-hidden="true" />
        <div>
          <p className="kufi">{t.brand}</p>
          <small>{workspace}</small>
        </div>
      </div>
      <nav aria-label={t.nav.label} className="gm-side-nav">
        {groups.map(({ group, label }) => {
          const items = sections.filter((s) => s.group === group);
          if (!items.length) return null;
          return (
            <div key={group} className="gm-navgroup">
              {label && <p className="gm-navlabel">{label}</p>}
              {items.map(({ href, label: text, Icon, active }) => (
                <Link key={href} href={classicHref(href, chatOnly)} className="gm-navlink" aria-current={active ? "page" : undefined}>
                  <Icon aria-hidden="true" strokeWidth={active ? 2.2 : 1.8} />
                  {text}
                  <Pending />
                </Link>
              ))}
            </div>
          );
        })}
      </nav>
      <div className="gm-side-foot">
        <Link href={settingsHref} className="gm-navlink" aria-current={onSettings ? "page" : undefined}>
          <Settings aria-hidden="true" strokeWidth={onSettings ? 2.2 : 1.8} />
          {t.layout.settings}
          <Pending />
        </Link>
      </div>
    </aside>
  );
}

/**
 * Screens load live data from Facebook and Instagram, which takes a few
 * seconds. Instead of a streamed loading screen — which left a hidden second
 * copy of every page in the document — the tapped tab shows it is working.
 */
export function Pending() {
  const { pending } = useLinkStatus();
  const t = useT();
  return pending ? <span className="gm-pending" role="status" aria-label={t.common.wait} /> : null;
}
