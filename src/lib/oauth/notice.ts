// A connect's ?error= code as a sentence, the newer codes included (the older ones: app/assistant/chat-connect-error.ts).

import { connectErrorNotice, type ConnectNotice } from "@/app/app/assistant/chat-connect-error";
import type { Dict } from "@/lib/i18n";
import { ENTRY_WORDS } from "@/lib/i18n/entry-fix-words";
import type { Lang } from "@/lib/i18n/lang";

export function connectNotice(code: string | undefined, lang: Lang, d: Pick<Dict, "settings" | "common">): ConnectNotice | null {
  const own = ENTRY_WORDS[lang].errors;
  if (code && Object.prototype.hasOwnProperty.call(own, code)) return { text: own[code as keyof typeof own], upgrade: false };
  return connectErrorNotice(code, d);
}
