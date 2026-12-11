// A small in-memory stand-in for the tables the team code touches (not a test file: no tests in here).
type Row = Record<string, any>;

function match(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (k === "tenantId_userId") return row.tenantId === v.tenantId && row.userId === v.userId;
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("gt" in v) return row[k] != null && row[k] > v.gt;
      if ("lt" in v) return row[k] != null && row[k] < v.lt;
      return false;
    }
    return (row[k] ?? null) === (v ?? null);
  });
}

function table(rows: Row[], extra?: (row: Row) => Row) {
  let n = 0;
  const out = (r: Row | undefined) => (r ? (extra ? extra(r) : r) : null);
  return {
    rows,
    findUnique: async ({ where }: { where: Row }) => out(rows.find((r) => match(r, where))),
    findFirst: async ({ where }: { where: Row }) => out(rows.find((r) => match(r, where))),
    findMany: async ({ where }: { where?: Row } = {}) => rows.filter((r) => match(r, where)).map((r) => out(r) as Row),
    count: async ({ where }: { where?: Row } = {}) => rows.filter((r) => match(r, where)).length,
    create: async ({ data }: { data: Row }) => {
      const row = { id: `id${++n}_${rows.length}`, createdAt: new Date(), ...data };
      rows.push(row);
      return row;
    },
    update: async ({ where, data }: { where: Row; data: Row }) => {
      const r = rows.find((x) => match(x, where));
      if (!r) throw new Error("not found");
      Object.assign(r, data);
      return r;
    },
    updateMany: async ({ where, data }: { where?: Row; data: Row }) => {
      const hit = rows.filter((r) => match(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    },
    delete: async ({ where }: { where: Row }) => {
      const i = rows.findIndex((x) => match(x, where));
      if (i < 0) throw new Error("not found");
      return rows.splice(i, 1)[0];
    },
    deleteMany: async ({ where }: { where?: Row } = {}) => {
      const keep = rows.filter((r) => !match(r, where));
      const count = rows.length - keep.length;
      rows.splice(0, rows.length, ...keep);
      return { count };
    },
  };
}

export function fakeTeamDb() {
  const data = {
    users: [] as Row[],
    tenants: [] as Row[],
    memberships: [] as Row[],
    invites: [] as Row[],
    audit: [] as Row[],
    grants: [] as Row[],
    keys: [] as Row[],
    codes: [] as Row[],
    links: [] as Row[],
    runs: [] as Row[],
    push: [] as Row[],
  };
  const db: Record<string, any> = {
    user: table(data.users),
    tenant: table(data.tenants),
    membership: table(data.memberships, (m) => ({ ...m, user: data.users.find((u) => u.id === m.userId) ?? {}, tenant: data.tenants.find((t) => t.id === m.tenantId) ?? {} })),
    teamInvite: table(data.invites, (i) => ({ ...i, tenant: data.tenants.find((t) => t.id === i.tenantId) ?? {} })),
    auditLog: table(data.audit),
    mcpGrant: table(data.grants),
    mcpApiKey: table(data.keys),
    mcpAuthCode: table(data.codes),
    mcpLink: table(data.links),
    chatRun: table(data.runs),
    pushSubscription: table(data.push),
  };
  db.$transaction = async (fn: (tx: unknown) => unknown) => fn(db);
  return { db, data };
}
