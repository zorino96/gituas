import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A parked Instagram post that does not go out is written on its row and in the log, with a text failure.ts can classify.

const m = vi.hoisted(() => ({ create: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), log: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { igPending: { create: m.create, findMany: m.findMany, update: m.update, updateMany: m.updateMany }, auditLog: { create: m.log } } }));
vi.mock("@/lib/publishers/instagram", async (orig) => ({ ...(await orig<typeof import("@/lib/publishers/instagram")>()), getIgCred: async () => ({ id: "c", igUserId: "123", token: "token", expiresAt: null }) }));
vi.mock("@/lib/vault", () => ({ vaultDecrypt: () => "token", vaultEncrypt: () => "sealed" }));

import { classifyFailure } from "@/lib/publishers/failure";
import { finishPendingInstagram, parkInstagramContainer } from "@/lib/publishers/instagram-finish";

let status = "FINISHED";
let publish: () => Promise<Response>;
const sent = () => vi.mocked(fetch).mock.calls.filter(([u]) => String(u).includes("media_publish")).length;

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset().mockResolvedValue({});
  m.updateMany.mockResolvedValue({ count: 1 });
  m.findMany.mockResolvedValue([{ id: "r1", tenantId: "t1", igUserId: "123", containerId: "c1", createdAt: new Date(), tries: 0 }]);
  status = "FINISHED";
  vi.stubGlobal("fetch", vi.fn(async (u: string) => (u.includes("media_publish") ? publish() : Response.json({ status_code: status }))));
});
afterEach(() => vi.unstubAllGlobals());

describe("finishPendingInstagram", () => {
  const saved = () => m.updateMany.mock.calls.at(-1)![0].data as { status: string; lastError: string };

  it.each([
    ["a refusal", async () => Response.json({ error: { message: "x", code: 190 } }, { status: 400 }), "FAILED", "reconnect"],
    ["no answer", async () => Promise.reject(new Error("reset")), "UNKNOWN", "maybe_published"],
    ["trouble at Instagram", async () => Response.json({ error: { code: 2 } }, { status: 500 }), "FAILED", "maybe_published"],
  ])("%s is kept with its class, logged, and sent once", async (_n, answer, st, kind) => {
    publish = answer;
    expect(await finishPendingInstagram()).toMatchObject({ failed: 1 });
    expect(saved().status).toBe(st);
    expect(classifyFailure(saved().lastError)).toBe(kind);
    expect(m.log.mock.calls[0][0].data).toMatchObject({ tenantId: "t1", action: "app.publish_failed", metadata: { target: "IG", accountId: "123" } });
    expect(sent()).toBe(1);
  });

  it("what an overlapping call published meanwhile stands", async () => {
    status = "PUBLISHED";
    m.updateMany.mockResolvedValue({ count: 0 });
    expect(await finishPendingInstagram()).toMatchObject({ failed: 0 });
    expect(m.updateMany.mock.calls[0][0].where).toEqual({ id: "r1", status: "WAITING" });
    expect(m.update).not.toHaveBeenCalled();
    expect(m.log).not.toHaveBeenCalled();
  });

  it("a container that was parked although the answer was lost counts as parked", async () => {
    m.create.mockRejectedValueOnce(new Error("connection lost")).mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
    expect(await parkInstagramContainer({ tenantId: "t1", igUserId: "123", containerId: "c1" })).toBe(true);
  });

  it("a video Instagram could not process is a file problem and is never published", async () => {
    status = "ERROR";
    await finishPendingInstagram();
    expect(classifyFailure(saved().lastError)).toBe("file");
    expect(sent()).toBe(0);
  });
});
