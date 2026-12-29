// What every MCP write tool shares: the request_id replay (the same id within 10 minutes gives the first answer back and does nothing twice),
// the call that is still running, and the one audit row each write call leaves. Used by writes.ts (the tools that wrap the chat's write
// tools) and by writes-more.ts (the tools that call a core function directly).
import { db } from "@/lib/db";
import type { McpToolCtx, McpToolResult } from "@/lib/mcp/tools/types";
import { noteFault } from "@/lib/ops/fault-words";

/** The same request_id within this time gives the first result back. */
export const IDEMPOTENCY_MS = 10 * 60_000;

async function clientNameOf(auth: McpToolCtx["auth"]): Promise<string> {
  try {
    if (auth.kind === "key") return (await db.mcpApiKey.findUnique({ where: { id: auth.id }, select: { name: true } }))?.name?.slice(0, 80) ?? "API key";
    const grant = await db.mcpGrant.findUnique({ where: { id: auth.id }, select: { clientId: true } });
    const client = grant ? await db.mcpClient.findUnique({ where: { clientId: grant.clientId }, select: { name: true } }) : null;
    return client?.name?.slice(0, 80) ?? "AI app";
  } catch {
    return "AI app";
  }
}

export const inFlight = new Map<string, Promise<McpToolResult>>();

/** What an earlier call with this request_id left: its answer, or "unknown" when it ended in doubt (it may have gone through). */
export async function earlierResult(tenantId: string, rid: string): Promise<{ kind: "done"; text: string } | { kind: "unknown" } | null> {
  try {
    const row = await db.auditLog.findFirst({
      where: {
        tenantId,
        action: "mcp.tool",
        createdAt: { gt: new Date(Date.now() - IDEMPOTENCY_MS) },
        AND: [{ metadata: { path: ["rid"], equals: rid } }, { OR: [{ metadata: { path: ["ok"], equals: true } }, { metadata: { path: ["reason"], equals: "unknown" } }] }],
      },
      orderBy: { createdAt: "desc" },
      select: { metadata: true },
    });
    const m = row?.metadata as { ok?: unknown; result?: unknown } | null | undefined;
    if (!m) return null;
    if (m.ok === true) return typeof m.result === "string" ? { kind: "done", text: m.result } : null;
    return { kind: "unknown" };
  } catch {
    return null;
  }
}

export const IN_DOUBT_SENTENCE = "The first attempt with this request_id may have gone through, so it was not repeated. Check Facebook, Instagram or YouTube before trying again with a new request_id.";

/** How much of a first answer a replay keeps; the first line (the JSON the models read) is always kept whole. */
const REPLAY_CHARS = 2_000;

/** The first line whole, then as many further lines as fit, cut on a line boundary: a replay never ends inside the JSON. */
function replayText(text: string): string {
  const [first, ...rest] = text.split("\n");
  let out = first;
  for (const line of rest) {
    if (out.length + 1 + line.length > REPLAY_CHARS) break;
    out += `\n${line}`;
  }
  return out;
}

/** One audit row per write call. The metadata never holds a token, a link or the words that were posted. */
export async function audit(c: McpToolCtx, tool: string, risk: string, ok: boolean, extra: { rid?: string; result?: string; reason?: string; told?: boolean }): Promise<void> {
  try {
    await db.auditLog.create({
      data: {
        tenantId: c.auth.tenantId,
        actor: "AI_CLAUDE",
        action: "mcp.tool",
        metadata: { clientName: await clientNameOf(c.auth), tokenId: c.auth.id, tool, risk, ok, userId: c.auth.userId, ...(extra.rid ? { rid: extra.rid } : {}), ...(extra.result ? { result: replayText(extra.result) } : {}), ...(extra.reason ? { reason: extra.reason } : {}) },
      },
    });
  } catch {
    // the change is done; a missing audit row must not undo the answer
  }
  // `told`: this failure reaches the owner another way already, or is no fault. A refusal and a limit are never one.
  if (!ok && !extra.told && (extra.reason === "failed" || extra.reason === "error" || extra.reason === "unknown")) noteFault("mcp", `${tool} ${extra.reason}`, c.auth.tenantId);
}

