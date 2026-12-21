// The Telegram chat tools as one list, and their names. The registry (registry.ts) offers them only to a workspace that has Telegram on:
// a workspace with no bot connected yet gets just the two base reads (status and guide), the rest appears once a bot is connected, which
// keeps what a model is sent on every call small. This file registers nothing and does nothing at load.
import type { ChatTool } from "../types";
import { telegramAlertTools } from "./more-tg-alerts";
import { telegramBusinessTools } from "./more-tg-business";
import { telegramPostTools } from "./more-tg-post";
import { telegramProfileTools } from "./more-tg-profile";
import { TELEGRAM_BASE_READ_NAMES, telegramReadTools } from "./more-tg-read";
import { telegramSendTools } from "./more-tg-send";

// Business mode tools exist only while TELEGRAM_BUSINESS=1 (read once at start): off, the list is exactly what it was.
const businessTools: ChatTool[] = process.env.TELEGRAM_BUSINESS === "1" ? telegramBusinessTools : [];

// Owner alert tools (PLAN-3) exist only while TELEGRAM_OWNER_ALERTS=1 (read once at start): off, the list is exactly what it was.
const alertTools: ChatTool[] = process.env.TELEGRAM_OWNER_ALERTS === "1" ? telegramAlertTools : [];

export const TELEGRAM_CHAT_TOOLS: ChatTool[] = [...telegramReadTools, ...telegramSendTools, ...telegramPostTools, ...telegramProfileTools, ...businessTools, ...alertTools];

/** Every Telegram tool name: offered only when the Telegram switch is on for the workspace. */
export const TELEGRAM_TOOL_NAMES: ReadonlySet<string> = new Set(TELEGRAM_CHAT_TOOLS.map((t) => t.name));

/** The only Telegram tools of a workspace that has no bot yet. */
export const TELEGRAM_BASE_NAMES: ReadonlySet<string> = new Set<string>(TELEGRAM_BASE_READ_NAMES);
