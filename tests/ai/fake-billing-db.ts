// An in-memory stand-in for the rows the allowance and the top-up balance live in. Every call waits one tick before it acts,
// so two calls running at once really interleave, and each single statement stays atomic as in Postgres.
import { monthKey } from "@/lib/billing/month";

type Row = Record<string, unknown>;
export const st = {
  usage: new Map<string, number>(),
  tenant: {} as Row,
  stores: [] as Row[],
  invoices: [] as Row[],
};

export function reset(tenant: Row = {}): void {
  st.usage.clear();
  st.stores = [];
  st.invoices = [];
  st.tenant = { kind: "MERCHANT", aiCreditUsd: 0, aiStarterGrantedAt: new Date(), gituasPlan: null, gituasPaidUntil: null, mcpPlan: null, mcpPaidUntil: null, ...tenant };
}

export const onPlan = (plan: string) => ({ gituasPlan: plan, gituasPaidUntil: new Date(Date.now() + 10 * 86_400_000) });
export const key = (metric: string, scope = "t1") => `${scope}|${monthKey()}|${metric}`;
export const count = (metric: string) => st.usage.get(key(metric)) ?? 0;
export const balance = () => st.tenant.aiCreditUsd as number;

// setImmediate, not a timer: still one turn of the event loop, and fast enough for the random payment histories.
const tick = () => new Promise<void>((r) => setImmediate(r));
const at = (w: Row) => `${w.tenantId}|${w.month}|${w.metric}`;
const matches = (row: Row, where: Row) =>
  Object.entries(where).every(([k, v]) => {
    const x = row[k];
    if (v && typeof v === "object" && !(v instanceof Date)) {
      const o = v as { in?: unknown[]; not?: unknown; gte?: Date; lt?: Date };
      if (o.in) return o.in.includes(x);
      if ("not" in o) return (x ?? null) !== o.not;
      if (o.gte) return (x as Date) >= o.gte;
      if (o.lt) return (x as Date) < o.lt;
      return true;
    }
    return (x ?? null) === v;
  });

export function fakeDbModule() {
  const db = {
    usage: {
      findUnique: async ({ where }: { where: { tenantId_month_metric: Row } }) => {
        await tick();
        const w = where.tenantId_month_metric;
        if (w.month === "welcome") return { count: 1 }; // the welcome gift counts as already given
        const count = st.usage.get(at(w));
        return count === undefined ? null : { count };
      },
      findMany: async ({ where }: { where: { tenantId: string; month?: string; metric: { in: string[] } } }) => {
        await tick();
        if (!where.month) return [...st.usage].map(([k, count]) => ({ k: k.split("|"), count })).filter(({ k }) => k[0] === where.tenantId && where.metric.in.includes(k[2])).map(({ k, count }) => ({ month: k[1], metric: k[2], count }));
        return where.metric.in.map((metric) => ({ metric, k: at({ ...where, metric }) })).filter((r) => st.usage.has(r.k)).map((r) => ({ metric: r.metric, count: st.usage.get(r.k)! }));
      },
      upsert: async ({ where, create, update }: { where: { tenantId_month_metric: Row }; create: { count: number }; update: { count: { increment: number } } }) => {
        await tick();
        if (!Number.isInteger(create.count)) throw new Error(`Usage.count is an integer, got ${create.count}`);
        const k = at(where.tenantId_month_metric);
        st.usage.set(k, st.usage.has(k) ? st.usage.get(k)! + update.count.increment : create.count);
      },
      updateMany: async ({ where, data }: { where: Row & { count?: { gt?: number; gte?: number; lt?: number; lte?: number } }; data: { count: number | { increment: number } | { decrement: number } } }) => {
        await tick();
        const k = at(where);
        const c = st.usage.get(k);
        const f = where.count ?? {};
        if (c === undefined || (f.gt !== undefined && !(c > f.gt)) || (f.gte !== undefined && !(c >= f.gte)) || (f.lt !== undefined && !(c < f.lt)) || (f.lte !== undefined && !(c <= f.lte))) return { count: 0 };
        st.usage.set(k, typeof data.count === "number" ? data.count : "increment" in data.count ? c + data.count.increment : c - data.count.decrement);
        return { count: 1 };
      },
    },
    tenant: {
      findUnique: async () => {
        await tick();
        return { ...st.tenant };
      },
      update: async ({ data }: { data: Row }) => void Object.assign(st.tenant, data),
    },
    store: {
      findMany: async () => st.stores.map((s) => ({ ...s })),
      findFirst: async ({ where }: { where: { id?: string; plan?: { not: string } } }) => st.stores.find((s) => (where.id === undefined || s.id === where.id) && (!where.plan || s.plan !== where.plan.not)) ?? null,
      findUnique: async ({ where }: { where: { id: string } }) => st.stores.find((s) => s.id === where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Row }) => void Object.assign(st.stores.find((s) => s.id === where.id)!, data),
    },
    invoice: {
      findUnique: async ({ where }: { where: Row }) => st.invoices.find((i) => i.id === where.id) ?? null,
      findFirst: async ({ where }: { where: Row }) => st.invoices.find((i) => matches(i, where)) ?? null,
      findMany: async ({ where, take }: { where: Row; take?: number }) =>
        st.invoices.filter((i) => matches(i, where)).sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime()).slice(0, take ?? Infinity),
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const rows = st.invoices.filter((i) => matches(i, where));
        rows.forEach((i) => Object.assign(i, data));
        return { count: rows.length };
      },
    },
    auditLog: { create: async () => undefined },
    // The statements on the balance: the all-or-nothing take, the spend that stops at zero, and the add.
    $executeRaw: async (strings: TemplateStringsArray, ...v: unknown[]) => {
      await tick();
      const q = strings.join("?");
      const have = (st.tenant.aiCreditUsd as number | null) ?? 0;
      const usd = v[0] as number;
      if (q.includes(">=")) {
        if (have < usd - 1e-9) return 0;
        st.tenant.aiCreditUsd = Math.max(0, have - usd);
      } else st.tenant.aiCreditUsd = q.includes("GREATEST") ? Math.max(0, have - usd) : have + usd;
      return 1;
    },
    $queryRaw: async () => [],
    $transaction: async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(db),
  };
  return { db };
}
