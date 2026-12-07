import { beforeEach, describe, expect, it, vi } from "vitest";

// The fair-use fence on the platform reads of /mcp: 300 a day on the Free plan (with the pay link), 2000 a day on every plan, paid ones too.
// The database is replaced by counters. What is tested is ours: the 301st read of a Free day is refused while the local reads stay free, a paid
// plan has no month bucket but the 2000 fence holds, a refused or failed read costs nothing, and the daily write fences are not touched.

const h = vi.hoisted(() => ({
  counters: new Map<string, number>(),
  tenant: {} as Record<string, unknown>,
}));

vi.mock("@/lib/db", () => {
  const key = (w: { tenantId: string; month: string; metric: string }) => `${w.tenantId}|${w.month}|${w.metric}`;
  return {
    db: {
      tenant: { findUnique: async () => h.tenant },
      usage: {
        upsert: async (a: { where: { tenantId_month_metric: { tenantId: string; month: string; metric: string } }; update: { count: { increment: number } } }) => {
          const k = key(a.where.tenantId_month_metric);
          const next = (h.counters.get(k) ?? 0) + a.update.count.increment;
          h.counters.set(k, next);
          return { count: next };
        },
        updateMany: async (a: { where: { tenantId: string; month: string; metric: string }; data: { count: { decrement: number } } }) => {
          const k = key(a.where);
          if ((h.counters.get(k) ?? 0) > 0) h.counters.set(k, (h.counters.get(k) ?? 0) - a.data.count.decrement);
          return { count: 1 };
        },
      },
    },
  };
});

import { baghdadDay } from "@/lib/ai/slots";
import { FREE_MCP_READS_PER_DAY, MCP_MONTH_METRIC, MCP_READ_DAY_METRIC, MCP_READS_PER_DAY, mcpMonth, takeRead } from "@/lib/mcp/limits";
import { isPlatformRead, withReadFence } from "@/lib/mcp/tools/read-fence";
import type { McpToolCtx, McpToolDef } from "@/lib/mcp/tools/types";

const T = "t1";
const LINK = "https://gituas.com/app/billing/confirm?product=MCP&plan=UNLIMITED&ws=t1";
const readsToday = () => h.counters.get(`${T}|${baghdadDay()}|${MCP_READ_DAY_METRIC}`) ?? 0;
const setReads = (n: number) => h.counters.set(`${T}|${baghdadDay()}|${MCP_READ_DAY_METRIC}`, n);
const future = new Date(Date.now() + 10 * 86_400_000);
const ctx = { auth: { tenantId: T, userId: "u1", role: "OWNER", scopes: ["read"] } } as unknown as McpToolCtx;

function fake(name: string, run: McpToolDef["run"] = async () => ({ text: "ok" })): McpToolDef {
  return { name, title: name, description: name, scope: "read", inputSchema: {}, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }, run };
}

beforeEach(() => {
  h.counters.clear();
  h.tenant = { mcpPlan: null, mcpPaidUntil: null, gituasPlan: null, gituasPaidUntil: null };
});

describe("takeRead", () => {
  it("has 300 reads a day on Free and 2000 on every plan", () => {
    expect([FREE_MCP_READS_PER_DAY, MCP_READS_PER_DAY]).toEqual([300, 2000]);
  });

  it("refuses the 301st platform read of a Free day, with the pay link, and the refused read keeps no place", async () => {
    for (let i = 0; i < 300; i++) expect((await takeRead(T)).ok).toBe(true);
    expect(readsToday()).toBe(300);
    const r = await takeRead(T);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.sentence).toContain("Tell the user in their language");
      expect(r.sentence).toContain("300 platform reads");
      expect(r.sentence).toContain(LINK);
    }
    expect(readsToday()).toBe(300);
  });

  it("a paid plan has no month bucket and is held at 2000 reads a day", async () => {
    h.tenant = { mcpPlan: "UNLIMITED", mcpPaidUntil: future };
    setReads(1999);
    expect((await takeRead(T)).ok).toBe(true); // the 2000th
    const r = await takeRead(T); // the 2001st
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.sentence).toContain("2000");
      expect(r.sentence).not.toContain("billing/confirm");
    }
    expect(readsToday()).toBe(2000);
    expect(h.counters.get(`${T}|${mcpMonth()}|${MCP_MONTH_METRIC}`)).toBeUndefined();
  });

  it("PRO and MAX are held at 2000 a day too, and a Free day does not carry to the next", async () => {
    h.tenant = { gituasPlan: "MAX", gituasPaidUntil: future };
    setReads(2000);
    expect((await takeRead(T)).ok).toBe(false);
    h.counters.delete(`${T}|${baghdadDay()}|${MCP_READ_DAY_METRIC}`);
    expect((await takeRead(T)).ok).toBe(true);
  });

  it("lets a read through when the count cannot be kept", async () => {
    h.tenant = null as never;
    const r = await takeRead(T);
    expect(r.ok).toBe(true);
  });
});

describe("withReadFence", () => {
  it("holds a platform read at the 301st of a Free day while a local read stays free", async () => {
    setReads(300);
    const platform = withReadFence(fake("get_insights"));
    const local = withReadFence(fake("get_plan"));
    const blocked = await platform.run({}, ctx);
    expect(blocked.isError).toBe(true);
    expect(blocked.text).toContain(LINK);
    expect((await local.run({}, ctx)).text).toBe("ok");
    expect((await withReadFence(fake("list_accounts")).run({}, ctx)).text).toBe("ok");
    expect(readsToday()).toBe(300);
  });

  it("counts a platform read once per call", async () => {
    const t = withReadFence(fake("list_comments"));
    await t.run({}, ctx);
    await t.run({}, ctx);
    expect(readsToday()).toBe(2);
  });

  it("gives the place back when the read itself fails", async () => {
    const t = withReadFence(fake("list_conversations", async () => ({ text: "Could not read that right now.", isError: true })));
    const r = await t.run({}, ctx);
    expect(r.isError).toBe(true);
    expect(readsToday()).toBe(0);
  });

  it("gives the place back when the read throws", async () => {
    const t = withReadFence(fake("list_comments", async () => {
      throw new Error("boom");
    }));
    await expect(t.run({}, ctx)).rejects.toThrow("boom");
    expect(readsToday()).toBe(0);
  });

  it("never wraps a write, a link tool or a local read", () => {
    const write: McpToolDef = { ...fake("reply_to_comment"), scope: "reply", annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true } };
    const link: McpToolDef = { ...fake("get_connect_link"), annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } };
    expect(withReadFence(write)).toBe(write);
    expect(withReadFence(link)).toBe(link);
    for (const n of ["list_accounts", "list_media", "get_plan", "get_coming_soon", "get_connect_link", "get_upload_link", "get_gituas_help", "list_scheduled_posts"]) {
      expect(isPlatformRead(fake(n)), n).toBe(false);
    }
    for (const n of ["get_insights", "list_comments", "list_conversations", "get_post_insights", "list_facebook_posts", "get_whatsapp_health", "list_instagram_mentions"]) {
      expect(isPlatformRead(fake(n)), n).toBe(true);
    }
  });
});
