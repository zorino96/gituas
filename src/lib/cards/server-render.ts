// A render page as a JPEG, made on the server: headless Chromium opens one of our render pages
// (the Studio's /studio-render/[id]) and screenshots it. A real browser, because nothing
// else shapes Kurdish text the way the page's own preview does.
import { existsSync } from "node:fs";

import puppeteer, { type Browser, type Page } from "puppeteer-core";


type Size = { width: number; height: number };
const viewportOf = (size: Size) => ({ ...size, deviceScaleFactor: 1 });
const RENDER_TIMEOUT_MS = 25_000;
const LAUNCH_TIMEOUT_MS = 15_000;
const STEP_TIMEOUT_MS = 15_000;

/** A Chrome on this machine: CHROME_PATH first, then where each system usually keeps it. */
function localChrome(): string {
  const byPlatform: Record<string, string[]> = {
    win32: [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    ],
    darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
    linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"],
  };
  const found = [process.env.CHROME_PATH, ...(byPlatform[process.platform] ?? [])].find((p) => !!p && existsSync(p));
  if (!found) throw new Error("Chrome was not found. Set CHROME_PATH to a Chrome or Chromium executable.");
  return found;
}

async function launch(size: Size): Promise<Browser> {
  if (process.env.VERCEL || process.env.PACKED_CHROMIUM === "1") {
    // Vercel (and our own server, PACKED_CHROMIUM=1) has no Chrome: @sparticuz/chromium unpacks one built for serverless.
    const { default: chromium } = await import("@sparticuz/chromium");
    return puppeteer.launch({
      args: await puppeteer.defaultArgs({ args: chromium.args, headless: "shell" }),
      executablePath: await chromium.executablePath(),
      headless: "shell",
      defaultViewport: viewportOf(size),
      timeout: LAUNCH_TIMEOUT_MS,
    });
  }
  return puppeteer.launch({ executablePath: localChrome(), headless: true, defaultViewport: viewportOf(size), timeout: LAUNCH_TIMEOUT_MS });
}

/**
 * Runs in the page, so it is a string: nothing the bundler does to this file can reach it.
 * Loads the fonts the card's own text needs, waits for its images, lets the headline fit
 * itself once more, then says what it sees.
 *
 * next/font adds a metric-matched fallback face for each font, src: local("Arial"). A serverless
 * Chromium has no Arial, so that face fails to load and rejects every load that names it: the
 * faces are judged one by one instead, and only a real face that failed counts as broken.
 */
const SETTLE = `(async () => {
  const card = document.getElementById("card");
  if (!card) return { found: false };
  const loads = [];
  for (const el of card.querySelectorAll("*")) {
    const own = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
    if (!own) continue;
    const cs = getComputedStyle(el);
    loads.push(document.fonts.load(cs.fontStyle + " " + cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily, own));
  }
  // One load covers the whole family list, fallback included, so its own result says little:
  // what counts is the state of each real face afterwards.
  await Promise.allSettled(loads);
  await document.fonts.ready;
  const real = Array.from(document.fonts).filter((f) => !/fallback/i.test(f.family));
  const faces = real.filter((f) => f.status === "loaded").length;
  const broken = real.filter((f) => f.status === "error").map((f) => f.family);
  const images = await Promise.all(Array.from(card.querySelectorAll("img")).map((img) =>
    img.complete
      ? img.naturalWidth > 0
      : new Promise((done) => {
          img.addEventListener("load", () => done(true), { once: true });
          img.addEventListener("error", () => done(false), { once: true });
        }),
  ));
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null))));
  const box = card.getBoundingClientRect();
  return {
    found: true,
    faces,
    broken,
    imagesOk: images.every(Boolean),
    overflow: !!card.querySelector('[data-overflow="1"]'),
    box: [box.left, box.top, box.width, box.height],
  };
})()`;

interface Settled {
  found: boolean;
  faces?: number;
  broken?: string[];
  imagesOk?: boolean;
  overflow?: boolean;
  box?: number[];
}

async function shoot(browser: Browser, url: string, size: Size): Promise<Buffer> {
  const page = await browser.newPage();
  // What the page asked for and did not get, by path only: named in the error if the render fails.
  const failed: string[] = [];
  page.on("requestfailed", (r) => {
    try {
      failed.push(new URL(r.url()).pathname);
    } catch {
      // Not a URL worth naming.
    }
  });
  try {
    return await shootPage(page, url, size);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(failed.length ? `${why} (did not load: ${failed.slice(0, 3).join(", ")})` : why);
  }
}

async function shootPage(page: Page, url: string, size: Size): Promise<Buffer> {
  page.setDefaultTimeout(STEP_TIMEOUT_MS);
  await page.setViewport(viewportOf(size));
  const res = await page.goto(url, { waitUntil: "load", timeout: STEP_TIMEOUT_MS });
  if (!res || !res.ok()) throw new Error(`The card page answered ${res ? res.status() : "nothing"}.`);
  // The headline carries data-overflow once the card has run in the browser and fitted its text.
  await page.waitForSelector("#card [data-overflow]");
  const state = (await page.evaluate(SETTLE)) as Settled;
  if (!state.found) throw new Error("The card page has no card.");
  if (!state.faces) throw new Error("The card's fonts did not load.");
  if (state.broken?.length) throw new Error(`A font did not load: ${state.broken[0]}.`);
  if (!state.imagesOk) throw new Error("An image on the card did not load.");
  if (state.overflow) throw new Error("The headline is too long for the card.");
  if (state.box?.join() !== [0, 0, size.width, size.height].join()) throw new Error(`The card is not ${size.width}×${size.height} at the page's corner.`);
  const card = await page.$("#card");
  if (!card) throw new Error("The card page has no card.");
  return Buffer.from(await card.screenshot({ type: "jpeg", quality: 92 }));
}

/** Close the browser whatever happened to the render; kill it if it will not close. */
async function shutdown(launching: Promise<Browser>): Promise<void> {
  try {
    const browser = await launching;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([browser.close(), new Promise((done) => (timer = setTimeout(done, 3000)))]).finally(() => clearTimeout(timer));
    browser.process()?.kill("SIGKILL");
  } catch {
    // It never started, or is already gone.
  }
}

/**
 * The end of the line of renders in this function instance. @sparticuz/chromium unpacks its
 * browser into /tmp on first use, and a second launch beside it can find the binary half
 * written; three browsers at once also need three times the memory. A render that fails
 * still lets the next one through.
 */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Any render page of ours, screenshotted the same way: its `#card` element must sit at the
 * page's corner at exactly `size`, with its fonts and images loaded and its text fitted
 * (`[data-overflow]`). One browser at a time: a render asked for while another is running waits for it to end, and its own 25 seconds only start then.
 */
export function renderUrlServer(url: string, size: Size): Promise<Buffer> {
  const mine = queue.then(() => renderNow(url, size));
  queue = mine.catch(() => undefined);
  return mine;
}

async function renderNow(url: string, size: Size): Promise<Buffer> {
  const launching = launch(size);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      launching.then((browser) => shoot(browser, url, size)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Rendering the card took longer than 25 seconds.")), RENDER_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    await shutdown(launching);
  }
}
