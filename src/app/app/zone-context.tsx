"use client";

// The workspace's time zone (zoneOf, src/lib/time-zone.ts), known to the layout on the server and read by the screens that show or take a time.

import { createContext, useContext } from "react";

import { DEFAULT_ZONE } from "@/lib/time-zone";

const ZoneContext = createContext<string>(DEFAULT_ZONE);

export function ZoneProvider({ value, children }: { value: string; children: React.ReactNode }) {
  return <ZoneContext.Provider value={value}>{children}</ZoneContext.Provider>;
}

export const useZone = (): string => useContext(ZoneContext);
