// A fake database and fake channels for the fault tests: only what the notices touch.
import { vi } from "vitest";

export interface Row {
  key: string;
  kind: string;
  data: Record<string, unknown>;
  createdAt: Date;
}

export function fake() {
  const rows = new Map<string, Row>();
  const messages: { threadId: string; content: string }[] = [];
  const modelOverlay = {
    createMany: vi.fn(async ({ data }: { data: Omit<Row, "createdAt">[] }) => {
      if (rows.has(data[0].key)) return { count: 0 };
      rows.set(data[0].key, { ...data[0], createdAt: new Date() });
      return { count: 1 };
    }),
    findUnique: vi.fn(async ({ where }: { where: { key: string } }) => rows.get(where.key) ?? null),
    findMany: vi.fn(async ({ where }: { where: { kind: string } }) => [...rows.values()].filter((r) => r.kind === where.kind)),
    update: vi.fn(async ({ where, data }: { where: { key: string }; data: { data: Record<string, unknown> } }) => {
      rows.get(where.key)!.data = data.data;
      return {};
    }),
    deleteMany: vi.fn(async () => ({ count: 0 })),
  };
  const db = {
    modelOverlay,
    user: { findMany: vi.fn(async () => [{ id: "boss", email: "Boss@example.test" }]) },
    membership: { findFirst: vi.fn(async () => ({ tenantId: "ws-boss" })) },
    chatThread: { findFirst: vi.fn(async (): Promise<{ id: string } | null> => null) },
    store: { findFirst: vi.fn(async () => ({ name: "Shop Nine" })) },
    tenant: { findFirst: vi.fn(async () => ({ id: "a-customer" })), findUnique: vi.fn(async () => ({ name: "Workspace Nine" })) },
  };
  return {
    rows,
    messages,
    db,
    createThread: vi.fn(async () => ({ id: "th-faults" })),
    appendMessage: vi.fn(async (threadId: string, m: { content: string }) => void messages.push({ threadId, content: m.content })),
    sendEmail: vi.fn(async (_: { to: string; subject: string; text: string; html: string }) => ({ ok: true })),
    sendPush: vi.fn(async (_userId: string, _payload: { title: string; body: string; url: string; tag?: string }) => 1),
  };
}
