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

describe("a carousel whose videos were not ready", () => {
  const row = (carousel: object) => ({ id: "r1", tenantId: "t1", igUserId: "123", containerId: "c1", carousel, createdAt: new Date(), tries: 0 });
  const items = { children: ["c1", "c2", "c3"], caption: "New collection" };
  let codes: Record<string, object>;
  let make: () => Promise<Response>;
  const bodies = (end: string) => vi.mocked(fetch).mock.calls.filter(([u, i]) => i?.method === "POST" && new URL(String(u)).pathname.endsWith(end)).map(([, i]) => new URLSearchParams(String(i!.body)));

  beforeEach(() => {
    codes = {};
    make = async () => Response.json({ id: "car1" });
    publish = async () => Response.json({ id: "ig1" });
    m.findMany.mockResolvedValue([row(items)]);
    vi.stubGlobal("fetch", vi.fn(async (u: string, i?: RequestInit) => {
      const path = new URL(u).pathname;
      if (path.endsWith("/media_publish")) return publish();
      if (i?.method === "POST") return make();
      return Response.json(codes[path.split("/").at(-1)!] ?? { status_code: "FINISHED", permalink: "https://www.instagram.com/p/ig1/" });
    }));
  });

  it("waits while one video is still processing: nothing is made and nothing is published", async () => {
    codes.c2 = { status_code: "IN_PROGRESS" };
    expect(await finishPendingInstagram()).toEqual({ published: 0, failed: 0, waiting: 1 });
    expect(bodies("/media")).toHaveLength(0);
    expect(bodies("/media_publish")).toHaveLength(0);
  });

  it("is made with every item in order and the caption once all are ready, and that carousel is published once", async () => {
    expect(await finishPendingInstagram()).toEqual({ published: 1, failed: 0, waiting: 0 });
    expect(bodies("/media").map((b) => Object.fromEntries(b))).toEqual([{ media_type: "CAROUSEL", children: "c1,c2,c3", caption: "New collection" }]);
    expect(bodies("/media_publish").map((b) => b.get("creation_id"))).toEqual(["car1"]);
  });

  it("a carousel already made is not made again on the next run", async () => {
    codes.car1 = { status_code: "IN_PROGRESS" };
    expect(await finishPendingInstagram()).toMatchObject({ waiting: 1 });
    expect(m.update.mock.calls[0][0].data.carousel).toEqual({ ...items, containerId: "car1" });
    m.findMany.mockResolvedValue([row({ ...items, containerId: "car1" })]);
    delete codes.car1;
    expect(await finishPendingInstagram()).toMatchObject({ published: 1 });
    expect(bodies("/media")).toHaveLength(1);
  });

  it("no answer while it is made is tried again later; a refusal is kept with its reason", async () => {
    make = async () => Promise.reject(new Error("reset"));
    expect(await finishPendingInstagram()).toMatchObject({ waiting: 1, failed: 0 });
    make = async () => Response.json({ error: { message: "bad children", code: 100 } }, { status: 400 });
    expect(await finishPendingInstagram()).toMatchObject({ failed: 1 });
    expect(m.updateMany.mock.calls.at(-1)![0].data.lastError).toMatch(/^Instagram carousel container: .*bad children/);
    expect(bodies("/media_publish")).toHaveLength(0);
  });

  it("an item Instagram could not process is named, with Instagram's own words", async () => {
    codes.c2 = { status_code: "ERROR", status: "Error: Media upload has failed with error code 2207026" };
    expect(await finishPendingInstagram()).toMatchObject({ failed: 1 });
    expect(m.updateMany.mock.calls.at(-1)![0].data.lastError).toBe("Instagram carousel item 2 status: ERROR: Error: Media upload has failed with error code 2207026");
    expect(classifyFailure("Instagram carousel item 2 status: ERROR: Error: Media upload has failed with error code 2207026")).toBe(classifyFailure("Instagram carousel item 2 status: ERROR"));
  });
});
