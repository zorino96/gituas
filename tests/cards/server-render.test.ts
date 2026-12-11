import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("puppeteer-core", () => ({ default: { launch: vi.fn() } }));

import puppeteer from "puppeteer-core";

import { renderUrlServer } from "@/lib/cards/server-render";

const CARD_W = 1080;
const CARD_H = 1350;
const SIZE = { width: CARD_W, height: CARD_H };
const urlOf = (id: string) => `http://localhost:3001/studio-render/${id}?t=token`;
const launch = vi.mocked(puppeteer.launch);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** How many browsers are open now, and the most that ever were at once. */
let open = 0;
let most = 0;
let visited: string[] = [];

/** A browser that renders any card after a short while, and counts itself. */
function browser(): unknown {
  const page = {
    on: () => undefined,
    setDefaultTimeout: () => undefined,
    setViewport: async () => undefined,
    goto: async (url: string) => {
      visited.push(url);
      await pause(15);
      return { ok: () => true, status: () => 200 };
    },
    waitForSelector: async () => undefined,
    evaluate: async () => ({ found: true, faces: 1, imagesOk: true, overflow: false, box: [0, 0, CARD_W, CARD_H] }),
    $: async () => ({ screenshot: async () => new Uint8Array([1, 2, 3]) }),
  };
  return {
    newPage: async () => page,
    close: async () => {
      open--;
    },
    process: () => null,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  // Any file that exists will do: the browser itself is the stub above.
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("CHROME_PATH", process.execPath);
  open = 0;
  most = 0;
  visited = [];
  launch.mockImplementation(async () => {
    open++;
    most = Math.max(most, open);
    await pause(5);
    return browser() as never;
  });
});

describe("renderUrlServer", () => {
  it("runs one browser at a time, in the order the renders were asked for", async () => {
    const cards = await Promise.all(["a", "b", "c"].map((id) => renderUrlServer(urlOf(id), SIZE)));
    expect(cards.map((c) => c.length)).toEqual([3, 3, 3]);
    expect(launch).toHaveBeenCalledTimes(3);
    expect(most).toBe(1);
    expect(open).toBe(0);
    expect(visited.map((u) => new URL(u).pathname)).toEqual(["a", "b", "c"].map((id) => `/studio-render/${id}`));
  });

  it("a render that fails does not hold up the next one", async () => {
    launch.mockImplementationOnce(async () => {
      throw new Error("no browser");
    });
    const [first, second] = await Promise.allSettled([renderUrlServer(urlOf("a"), SIZE), renderUrlServer(urlOf("b"), SIZE)]);
    expect(first).toMatchObject({ status: "rejected", reason: expect.objectContaining({ message: "no browser" }) });
    expect(second.status).toBe("fulfilled");
    expect(most).toBe(1);
  });
});
