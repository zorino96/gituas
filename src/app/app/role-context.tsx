"use client";

// The signed-in person's role in this workspace, known to the layout on the server and read by the menu in the browser (it hides the pages
// a role is refused anyway). The server checks stay the real gate; this only decides what is drawn.

import { createContext, useContext } from "react";

import type { Role } from "@/lib/workspace/roles";

const RoleContext = createContext<Role | null>(null);

export function RoleProvider({ value, children }: { value: Role; children: React.ReactNode }) {
  return <RoleContext.Provider value={value}>{children}</RoleContext.Provider>;
}

export const useRole = (): Role | null => useContext(RoleContext);
