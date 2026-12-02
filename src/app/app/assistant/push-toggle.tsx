"use client";

// The sidebar's "Notify me" row. Hidden while push is off on the server or the browser cannot do it.

import { Bell, BellOff, BellRing } from "lucide-react";

import { useT } from "@/lib/i18n/client";
import { usePush } from "./use-push";

export function PushToggle() {
  const p = useT().chat.sidebar.push;
  const { state, error, toggle } = usePush();
  if (state === "hidden") return null;
  if (state === "ios") return <p className="ch-push-note">{p.iosHint}</p>;
  const on = state === "on";
  const Icon = on ? BellRing : state === "denied" ? BellOff : Bell;
  return (
    <>
      <button type="button" className="gm-navlink" onClick={toggle} disabled={state === "busy"} aria-pressed={on}>
        <Icon aria-hidden="true" strokeWidth={1.8} />
        {on ? p.disable : p.enable}
      </button>
      {state === "denied" && <p className="ch-push-note">{p.denied}</p>}
      {error === "failed" && (
        <p className="ch-push-note" role="alert">
          {p.failed}
        </p>
      )}
    </>
  );
}
