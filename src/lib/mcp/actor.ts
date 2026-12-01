// Who an MCP tool call acts as. The browser app learns "who is asking" from the NextAuth session cookie; an MCP request has a bearer
// token instead and no session. `withActor({ userId, tenantId }, fn)` runs `fn` as that person in that workspace, and
// `currentWorkspace()`, `listWorkspaces()` and the schedule action consult it before the session. Outside withActor nothing changes.
// Only the MCP route sets it, after it has checked the token. The role is never carried here: it is re-read from Membership.
import { AsyncLocalStorage } from "node:async_hooks";

export interface McpActor {
  userId: string;
  tenantId: string;
}

const store = new AsyncLocalStorage<McpActor>();

/** Run `fn` acting as this person in this workspace. Parallel calls each keep their own actor. */
export function withActor<T>(actor: McpActor, fn: () => Promise<T>): Promise<T> {
  return store.run({ userId: actor.userId, tenantId: actor.tenantId }, fn);
}

/** The actor of the current work, if it runs inside withActor. */
export function currentActor(): McpActor | undefined {
  return store.getStore();
}
