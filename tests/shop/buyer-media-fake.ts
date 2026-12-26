// A message table that answers the `where` clauses buyer-media.ts and the pipeline really use, so that who takes over whom
// is tested against rows and not against canned answers.

export type Row = Record<string, unknown> & { id: string; createdAt: Date };
type Where = Record<string, unknown>;

export function matches(row: Record<string, unknown>, where: Where): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (key === "OR") return (want as Where[]).some((w) => matches(row, w));
    if (key === "NOT") return !matches(row, want as Where);
    const is = (row[key] ?? null) as never;
    if (want === undefined) return true;
    if (want === null || typeof want !== "object" || want instanceof Date) return is === want;
    return Object.entries(want as Where).every(([op, v]) => {
      if (op === "not") return is !== v;
      if (op === "in") return (v as unknown[]).includes(is);
      if (op === "contains") return is !== null && String(is).includes(v as string);
      if (op === "startsWith") return is !== null && String(is).startsWith(v as string);
      if (is === null) return false;
      if (op === "gt") return is > (v as never);
      if (op === "gte") return is >= (v as never);
      if (op === "lt") return is < (v as never);
      if (op === "lte") return is <= (v as never);
      throw new Error(`unknown filter ${op}`);
    });
  });
}

type Order = Record<string, "asc" | "desc">;

export function messageTable(rows: Row[]) {
  const find = (where: Where, orderBy?: Order | Order[]) => {
    const out = rows.filter((r) => matches(r, where));
    const by = orderBy ? [orderBy].flat() : [];
    return out.sort((a, b) => {
      for (const o of by) {
        const [k, dir] = Object.entries(o)[0];
        const x = a[k] as never;
        const y = b[k] as never;
        if (x < y) return dir === "asc" ? -1 : 1;
        if (x > y) return dir === "asc" ? 1 : -1;
      }
      return 0;
    });
  };
  return {
    findMany: async (a: { where: Where; orderBy?: Order | Order[]; take?: number }) => find(a.where, a.orderBy).slice(0, a.take).map((r) => ({ ...r })),
    findFirst: async (a: { where: Where; orderBy?: Order | Order[] }) => {
      const r = find(a.where, a.orderBy)[0];
      return r ? { ...r } : null;
    },
    count: async (a: { where: Where }) => find(a.where).length,
    update: async (a: { where: Where; data: Where }) => Object.assign(rows.find((r) => r.id === a.where.id)!, a.data),
    updateMany: async (a: { where: Where; data: Where }) => {
      const hit = find(a.where);
      for (const r of hit) Object.assign(r, a.data);
      return { count: hit.length };
    },
  };
}
