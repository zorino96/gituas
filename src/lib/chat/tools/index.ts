// Every tool the chat has, and the one list /mcp is built from (src/lib/tools/registry.ts says how each one reaches /mcp). The lists are built
// in their own files; this is the only place that joins them.

import type { ChatTool } from "../types";
import { MORE_WA_TOOLS } from "./more-wa";
import { READ_TOOLS } from "./reads";
import { MORE_READ_TOOLS } from "./reads-more";
import { ACCOUNT_READ_TOOLS } from "./reads-accounts";
import { GROUP_READ_TOOLS } from "./reads-groups";
import { HELP_READ_TOOLS } from "./reads-help";
import { LANGUAGE_READ_TOOLS } from "./reads-language";
import { COACH_TOOLS } from "./reads-coach";
import { HEALTH_READ_TOOLS } from "./reads-health";

import { PICTURE_TOOLS } from "./reads-picture";
import { RULE_READ_TOOLS } from "./reads-rules";
import { SOON_READ_TOOLS } from "./reads-soon";
import { WEB_READ_TOOLS } from "./reads-web";
import { WRITE_TOOLS } from "./writes";
import { EXTRA_WRITE_TOOLS } from "./writes-extra";
import { sendMessageMedia } from "./writes-media";
import { BULK_WRITE_TOOLS } from "./writes-bulk";
import { MORE_WRITE_TOOLS } from "./writes-more";
import { ACCOUNT_WRITE_TOOLS } from "./writes-accounts";

import { GOAL_WRITE_TOOLS } from "./writes-goal";
import { RESET_WRITE_TOOLS } from "./writes-reset";
import { RULE_WRITE_TOOLS } from "./writes-rules";
import { TIKTOK_ADS_WRITE_TOOLS } from "./writes-tiktok-ads";
import { RESEARCH_WRITE_TOOLS } from "./writes-research";
import { MORE_FB_TOOLS } from "./more-fb";
import { MORE_IG_TOOLS } from "./more-ig";
import { MORE_YT_TT_TOOLS } from "./more-yt-tt";
import { TELEGRAM_CHAT_TOOLS } from "./more-tg-index";
import { PLAYBOOK_READ_TOOLS } from "./reads-playbook";
import { PLAYBOOK_WRITE_TOOLS } from "./writes-playbook";

export const ALL_TOOLS: ChatTool[] = [...READ_TOOLS, ...PICTURE_TOOLS, ...COACH_TOOLS, ...RULE_READ_TOOLS, ...HEALTH_READ_TOOLS, ...ACCOUNT_READ_TOOLS, ...LANGUAGE_READ_TOOLS, ...SOON_READ_TOOLS, ...WEB_READ_TOOLS, ...GROUP_READ_TOOLS, ...HELP_READ_TOOLS, ...WRITE_TOOLS, ...BULK_WRITE_TOOLS, ...RULE_WRITE_TOOLS, ...ACCOUNT_WRITE_TOOLS, ...RESET_WRITE_TOOLS, ...GOAL_WRITE_TOOLS, ...TIKTOK_ADS_WRITE_TOOLS, ...MORE_READ_TOOLS, ...MORE_WRITE_TOOLS, sendMessageMedia, ...EXTRA_WRITE_TOOLS, ...MORE_FB_TOOLS, ...MORE_IG_TOOLS, ...MORE_YT_TT_TOOLS, ...MORE_WA_TOOLS, ...RESEARCH_WRITE_TOOLS, ...TELEGRAM_CHAT_TOOLS, ...PLAYBOOK_READ_TOOLS, ...PLAYBOOK_WRITE_TOOLS];
