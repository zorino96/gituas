"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { useT } from "@/lib/i18n/client";
import { setTimeZoneAction } from "../workspace-actions";

export interface ZoneOption {
  zone: string;
  /** "Europe/Berlin (UTC+01:00)": made on the server, so server and browser write the same list. */
  label: string;
}

/** The workspace's time zone. Saved as soon as it is chosen, like the language; the screens are then drawn again on the new clock. */
export function ZoneCard({ current, options }: { current: string; options: ZoneOption[] }) {
  const z = useT().settings.zone;
  const router = useRouter();
  const [zone, setZone] = useState(current);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  function choose(next: string) {
    const before = zone;
    setZone(next);
    setMessage(null);
    start(async () => {
      const r = await setTimeZoneAction(next);
      if (!r.ok) setZone(before);
      setMessage(r.ok ? { ok: true, text: z.saved } : { ok: false, text: r.error });
      if (r.ok) router.refresh();
    });
  }

  return (
    <div className="gm-card" style={{ marginBottom: 14 }}>
      <b className="kufi">{z.title}</b>
      <p className="gm-hint">{z.hint}</p>
      <select className="gm-input gm-ltr" aria-label={z.label} value={zone} disabled={pending} onChange={(e) => choose(e.target.value)}>
        {options.map((o) => (
          <option key={o.zone} value={o.zone}>
            {o.label}
          </option>
        ))}
      </select>
      {message && (
        <p className={message.ok ? "gm-ok" : "gm-err"} role="status">
          {message.text}
        </p>
      )}
    </div>
  );
}
