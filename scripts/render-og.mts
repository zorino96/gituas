// Renders the website's share pictures (Open Graph, 1200x630) in headless Chrome, so Kurdish and Arabic are shaped by
// the browser's own text engine (Satori / ImageResponse does not shape Arabic script reliably).
//
//   npx tsx scripts/render-og.mts            all of them
//   npx tsx scripts/render-og.mts pricing    one page type, every language
//
// Writes public/og/<key>-<lang>.png for key in home, pricing, guides, mcp, connect-ai, facts and lang in en, ku, ar,
// and in es, pt for the pages those two have (no facts page). A second argument picks one language: "all es".
// src/lib/site/seo.ts (ogImage) uses a file as soon as it exists and falls back to gituas-1200x630.png before that.
// Needs a Chrome on this machine (CHROME_PATH, or where each system keeps it) and an internet connection for the fonts
// (the site's own: IBM Plex Sans Arabic and Noto Kufi Arabic for Kurdish and Arabic, Instrument Sans and Fraunces for English).
// The pictures carry no price and no number, so they never go out of date; the page they stand for says the details.
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";

import puppeteer from "puppeteer-core";

type Lang = "en" | "ku" | "ar" | "es" | "pt";
type Key = "home" | "pricing" | "guides" | "mcp" | "connect-ai" | "facts";

const LANGS: Lang[] = ["en", "ku", "ar", "es", "pt"];
const KEYS: Key[] = ["home", "pricing", "guides", "mcp", "connect-ai", "facts"];

/** The words on each picture: the page's name and one line about it, written in the page's own language (same words as the pages' titles). */
const WORDS: Record<Key, Partial<Record<Lang, { title: string; line: string }>>> = {
  home: {
    en: { title: "Say it once in Claude. Gituas keeps doing it.", line: "Post, schedule, reply and set rules on your social accounts. Plus a shop bot, orders and video ads." },
    ku: { title: "جارێک بە Claude بڵێ. گیتواس بەردەوام بۆت دەیکات.", line: "پۆست، کاتبەندی، وەڵام و یاسا بۆ ئەکاونتەکانت. لەگەڵ بۆتی دوکان، داواکاری و ڤیدیۆی ڕیکلام." },
    ar: { title: "قلها مرة واحدة في Claude، وGituas يواصل تنفيذها.", line: "انشر وجدوِل وردّ وضع قواعد على حساباتك. ومعها بوت للمتجر وطلبات وإعلانات فيديو." },
    es: { title: "Dilo una vez en Claude. Gituas lo sigue haciendo.", line: "Publica, programa, responde y crea reglas en tus redes. Además, bot de ventas y pedidos." },
    pt: { title: "Diga uma vez no Claude. O Gituas continua fazendo.", line: "Publique, agende, responda e crie regras nas suas redes. E mais: robô da loja e pedidos." },
  },
  pricing: {
    en: { title: "Gituas pricing", line: "MCP Free and MCP Unlimited for your AI app, then AI plans. All prices in US dollars." },
    ku: { title: "نرخی گیتواس", line: "MCP بۆ ئەپی AI‌ـەکەت، پاشان پلانەکانی AI. هەموو نرخەکان بە دۆلاری ئەمریکی." },
    ar: { title: "أسعار Gituas", line: "خطتا MCP لتطبيقك الذكي، ثم خطط الذكاء الاصطناعي. كل الأسعار بالدولار الأمريكي." },
    es: { title: "Precios de Gituas", line: "MCP Free y MCP Unlimited para tu app de IA, y después los planes de IA. Precios en dólares." },
    pt: { title: "Preços do Gituas", line: "MCP Free e MCP Unlimited para o seu aplicativo de IA, depois os planos de IA. Preços em dólar." },
  },
  guides: {
    en: { title: "Guides", line: "The MCP server, automatic replies, orders and video ads." },
    ku: { title: "ڕێنمایی", line: "سێرڤەری MCP، وەڵامی خۆکار، داواکاری و ڤیدیۆی ڕیکلام." },
    ar: { title: "الأدلة", line: "خادم MCP والردود التلقائية والطلبات وإعلانات الفيديو." },
    es: { title: "Guías", line: "Comentarios, mensajes y publicaciones desde Claude." },
    pt: { title: "Guias", line: "Comentários, mensagens e posts pelo Claude." },
  },
  mcp: {
    en: { title: "The Gituas MCP server", line: "Connect your AI app to your Facebook, Instagram, TikTok, YouTube and WhatsApp accounts." },
    ku: { title: "سێرڤەری MCP ی گیتواس", line: "ئەپی AI ی خۆت بە ئەکاونتەکانی فەیسبووک، ئینستاگرام، تیکتۆک، یوتیوب و واتسئاپەوە ببەستەوە." },
    ar: { title: "خادم MCP من Gituas", line: "اربط تطبيق الذكاء الاصطناعي بحساباتك على فيسبوك وإنستغرام وتيك توك ويوتيوب وواتساب." },
    es: { title: "El servidor MCP de Gituas", line: "Conecta tu app de IA a tus cuentas de Facebook, Instagram, WhatsApp, Telegram, TikTok y YouTube." },
    pt: { title: "O servidor MCP do Gituas", line: "Conecte seu aplicativo de IA às contas do Facebook, Instagram, WhatsApp, Telegram, TikTok e YouTube." },
  },
  "connect-ai": {
    en: { title: "Connect your AI app to Gituas", line: "Claude, ChatGPT and OpenCode, with one address." },
    ku: { title: "ئەپی AI ی خۆت بە گیتواس ببەستەوە", line: "Claude، ChatGPT و OpenCode، بە یەک ناونیشان." },
    ar: { title: "اربط تطبيق الذكاء الاصطناعي بـ Gituas", line: "Claude وChatGPT وOpenCode بعنوان واحد." },
    es: { title: "Conecta tu app de IA a Gituas", line: "Claude, ChatGPT y OpenCode, con una sola dirección." },
    pt: { title: "Conecte seu aplicativo de IA ao Gituas", line: "Claude, ChatGPT e OpenCode, com um só endereço." },
  },
  facts: {
    en: { title: "Gituas facts", line: "What Gituas is, what it costs and what it does not do." },
    ku: { title: "پوختەی زانیارییەکانی گیتواس", line: "گیتواس چییە، نرخەکەی چەندە و چی ناکات." },
    ar: { title: "معلومات أساسية عن Gituas", line: "ما هو Gituas، وكم يكلف، وما الذي لا يفعله." },
  },
};

const FONTS = "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600&family=IBM+Plex+Sans+Arabic:wght@400;600&family=Instrument+Sans:wght@400;600&family=Noto+Kufi+Arabic:wght@600;700&display=swap";

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function page(key: Key, lang: Lang, logo: string): string {
  const w = WORDS[key][lang]!;
  const rtl = lang === "ku" || lang === "ar";
  const display = rtl ? `"Noto Kufi Arabic", "IBM Plex Sans Arabic", "Segoe UI", Tahoma, sans-serif` : `Fraunces, Georgia, serif`;
  const sans = rtl ? `"IBM Plex Sans Arabic", "Segoe UI", Tahoma, sans-serif` : `"Instrument Sans", "Segoe UI", sans-serif`;
  return `<!doctype html>
<html lang="${lang === "ku" ? "ckb" : lang}" dir="${rtl ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8">
<link rel="stylesheet" href="${FONTS}">
<style>
  * { box-sizing: border-box; margin: 0; }
  body { width: 1200px; height: 630px; overflow: hidden; color: #efeadb; font-family: ${sans};
    background: radial-gradient(760px 420px at 88% -60px, rgba(227,178,60,0.22), transparent 70%), radial-gradient(800px 560px at -8% 40%, rgba(60,90,200,0.16), transparent 70%), linear-gradient(180deg, #070a14 0%, #0b1226 60%, #0a1020 100%); }
  .wrap { height: 630px; padding: 64px 76px; display: flex; flex-direction: column; justify-content: space-between; }
  .brand { display: flex; align-items: center; gap: 18px; font-family: "Instrument Sans", "Segoe UI", sans-serif; font-size: 34px; font-weight: 600; letter-spacing: 0.02em; direction: ltr; }
  .brand img { width: 64px; height: 64px; }
  .bar { width: 88px; height: 6px; border-radius: 3px; background: #e3b23c; margin-bottom: 30px; }
  h1 { font-family: ${display}; font-weight: ${rtl ? 700 : 600}; font-size: ${w.title.length > (rtl ? 40 : 48) ? 62 : 76}px; line-height: ${rtl ? 1.45 : 1.12}; max-width: 1020px; }
  p { margin-top: 26px; font-size: 33px; line-height: ${rtl ? 1.7 : 1.4}; color: rgba(239,234,219,0.78); max-width: 980px; }
  .foot { font-family: "Instrument Sans", "Segoe UI", sans-serif; font-size: 28px; color: #e3b23c; direction: ltr; text-align: ${rtl ? "right" : "left"}; }
  .brand { justify-content: ${rtl ? "flex-end" : "flex-start"}; }
</style>
</head>
<body>
<div class="wrap">
  <div class="brand"><img src="${logo}" alt=""><span>Gituas</span></div>
  <div><div class="bar" style="margin-${rtl ? "right" : "left"}:0"></div><h1>${escapeHtml(w.title)}</h1><p>${escapeHtml(w.line)}</p></div>
  <div class="foot">gituas.com</div>
</div>
</body>
</html>`;
}

/** A Chrome on this machine: CHROME_PATH first, then where each system usually keeps it. */
function localChrome(): string {
  const byPlatform: Record<string, string[]> = {
    win32: ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"],
    darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
    linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"],
  };
  const found = [process.env.CHROME_PATH, ...(byPlatform[process.platform] ?? [])].find((p) => !!p && existsSync(p));
  if (!found) throw new Error("Chrome was not found. Set CHROME_PATH to a Chrome or Chromium executable.");
  return found;
}

const only = process.argv[2] === "all" ? undefined : (process.argv[2] as Key | undefined);
const oneLang = process.argv[3] as Lang | undefined;
if ((only && !KEYS.includes(only)) || (oneLang && !LANGS.includes(oneLang))) {
  console.error(`use: [all|${KEYS.join("|")}] [${LANGS.join("|")}]`);
  process.exit(1);
}

const outDir = path.join(process.cwd(), "public", "og");
await mkdir(outDir, { recursive: true });
const logo = `data:image/png;base64,${(await readFile(path.join(process.cwd(), "public", "brand", "gituas-mark-512.png"))).toString("base64")}`;

const browser = await puppeteer.launch({ executablePath: localChrome(), headless: true, defaultViewport: { width: 1200, height: 630, deviceScaleFactor: 1 } });
try {
  for (const key of only ? [only] : KEYS) {
    for (const lang of oneLang ? [oneLang] : LANGS) {
      if (!WORDS[key][lang]) continue;
      const tab = await browser.newPage();
      await tab.setContent(page(key, lang, logo), { waitUntil: "networkidle0", timeout: 30_000 });
      await tab.evaluate(() => document.fonts.ready);
      const file = path.join(outDir, `${key}-${lang}.png`);
      await tab.screenshot({ path: file as `${string}.png`, type: "png" });
      await tab.close();
      console.log(`wrote ${path.relative(process.cwd(), file)}`);
    }
  }
} finally {
  await browser.close();
}
