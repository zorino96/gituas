import { NextResponse, type NextRequest } from "next/server";

import { clientIp } from "@/lib/client-ip";
import { db } from "@/lib/db";
import { publicUrl, rootLang, SITE_COOKIE } from "@/lib/hosts";
import { LANG_COOKIE } from "@/lib/i18n/lang";
import { browserLike, firstClickToday, forgetClick } from "@/lib/partners/click-guard";
import { cleanCode } from "@/lib/partners/code";
import { baghdadDay, REF_COOKIE, REF_DAY_COOKIE, refCookieOptions, refDayCookieOptions } from "@/lib/partners/cookies";
import { partnersEnabled } from "@/lib/partners/flag";

// A partner's link, https://gituas.com/r/<code>. It never fails and never shows an error: an unknown, inactive or badly written
// code simply opens the home page. A known one counts one click per browser per day and remembers the partner for 60 days
// (first touch wins), then opens the home page in the visitor's language. Nothing about the visitor is stored but that cookie.

type Ctx = { params: Promise<{ code: string }> };

function home(req: NextRequest): NextResponse {
  const lang = rootLang({ cookie: req.cookies.get(LANG_COOKIE)?.value, site: req.cookies.get(SITE_COOKIE)?.value, acceptLanguage: req.headers.get("accept-language"), country: req.headers.get("cf-ipcountry") });
  const res = NextResponse.redirect(`${publicUrl(req).origin}/${lang}`, 302);
  res.headers.set("Cache-Control", "private, no-store");
  res.headers.set("Vary", "Cookie, Accept-Language");
  return res;
}

async function visit(req: NextRequest, ctx: Ctx, counts: boolean): Promise<Response> {
  if (!partnersEnabled()) return new Response(null, { status: 404 });
  const res = home(req);
  try {
    const code = cleanCode((await ctx.params).code);
    if (!code) return res;
    const partner = await db.partner.findUnique({ where: { code }, select: { id: true, code: true, active: true } });
    if (!partner?.active) return res;
    // Only a GET from a browser-like user agent counts. Link-preview bots, crawlers, scripts and HEAD checks get the redirect only.
    const ua = req.headers.get("user-agent") ?? "";
    if (!counts || !browserLike(ua)) return res;
    const ip = clientIp(req.headers);

    // First touch wins: the cookie is written only when the browser has no valid one (a known, active partner).
    const held = cleanCode(req.cookies.get(REF_COOKIE)?.value);
    let keep = false;
    if (held) {
      if (held === partner.code) keep = true;
      else {
        try {
          keep = !!(await db.partner.findUnique({ where: { code: held }, select: { active: true } }))?.active;
        } catch {
          keep = true; // cannot tell: leave the existing cookie alone
        }
      }
    }
    if (!keep) res.cookies.set(REF_COOKIE, partner.code, refCookieOptions());

    // One count per browser per Baghdad day, across all partners. A count that fails is simply lost; the visitor never sees it.
    const today = baghdadDay(new Date());
    // Without the day cookie, this process still counts one client (ip + user agent, hashed in memory only) once a day.
    if (req.cookies.get(REF_DAY_COOKIE)?.value !== today && firstClickToday(ip, ua, today, partner.code)) {
      try {
        const day = new Date(`${today}T00:00:00.000Z`);
        await db.partnerClick.upsert({
          where: { partnerId_day: { partnerId: partner.id, day } },
          create: { partnerId: partner.id, day, count: 1 },
          update: { count: { increment: 1 } },
        });
        res.cookies.set(REF_DAY_COOKIE, today, refDayCookieOptions());
      } catch {
        forgetClick(ip, ua, today, partner.code); // the count was lost: the same client may count on its next visit
      }
    }
  } catch {
    // A database or any other error: the visitor still lands on the home page.
  }
  return res;
}

export async function GET(req: NextRequest, ctx: Ctx): Promise<Response> {
  return visit(req, ctx, true);
}

export async function HEAD(req: NextRequest, ctx: Ctx): Promise<Response> {
  return visit(req, ctx, false);
}
