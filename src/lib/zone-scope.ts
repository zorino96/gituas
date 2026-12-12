// The time zone of the work being done, for the chat and MCP tools. Their result shapes are small functions many levels below the request,
// so the zone is carried beside the call, like the chosen accounts (src/lib/oauth/account-scope.ts). Set once, where the person is known
// (the chat routes, the MCP server, the weekly note); outside withZone it is Baghdad time.
import { AsyncLocalStorage } from "node:async_hooks";

import { DEFAULT_ZONE } from "@/lib/time-zone";

const scope = new AsyncLocalStorage<string>();

/** Run `fn` on this zone's clock (left out: Baghdad time). */
export function withZone<T>(zone: string | undefined, fn: () => Promise<T>): Promise<T> {
  return scope.run(zone ?? DEFAULT_ZONE, fn);
}

/** The zone of the current work. */
export function currentZone(): string {
  return scope.getStore() ?? DEFAULT_ZONE;
}
