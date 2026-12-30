"use client";

// Today's offer of "Notify me", shown while somebody waits: the push about waiting buyers and new orders reaches only a browser
// that asked for it. Hidden where push is off, unsupported or already on.

import { Bell } from "lucide-react";

import { useT } from "@/lib/i18n/client";
import { usePush } from "./assistant/use-push";

export function TodayPush() {
  const words = useT().chat.sidebar.push;
  const { state, toggle } = usePush();
  if (state !== "off") return null;
  return (
    <button type="button" className="gm-btn small quiet" style={{ marginBottom: 14 }} onClick={toggle}>
      <Bell aria-hidden="true" width={16} height={16} /> {words.enable}
    </button>
  );
}
