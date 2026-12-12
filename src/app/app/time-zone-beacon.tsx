"use client";

// Tells the server the browser's time zone once, for a new workspace opened outside Iraq (the layout shows it only until a zone is saved). Draws nothing.

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { saveTimeZoneAction } from "./workspace-actions";

export function TimeZoneBeacon() {
  const router = useRouter();
  useEffect(() => {
    // The screen was drawn on Baghdad time: once the zone is saved it is drawn again.
    saveTimeZoneAction(Intl.DateTimeFormat().resolvedOptions().timeZone)
      .then((r) => r.ok && router.refresh())
      .catch(() => undefined);
  }, [router]);
  return null;
}
