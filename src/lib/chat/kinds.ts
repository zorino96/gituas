// Where the chat's links point: the shop lives on gituas.com/app (the host rules in src/lib/hosts.ts bounce any other prefix).

import type { ChatKind } from "./types";

export const baseOf = (_kind: ChatKind): "/app" => "/app";
export const assistantPath = (kind: ChatKind): string => `${baseOf(kind)}/assistant`;
