// Proof slots for the homepage: a demo video, a trust bar, customer quotes. Plain server components. Each one renders
// NOTHING (null) until the owner has filled real data in src/lib/site/proof.ts, and a record with a blank required field is skipped.
// No structured data (Review, AggregateRating) is written for any of this.

import { DEMO_VIDEO, TESTIMONIALS, TRUST_METRICS, type DemoVideo, type Testimonial, type TrustMetric } from "@/lib/site/proof";
import { DEMO_STEPS_ES } from "@/lib/site/chrome.es";
import { DEMO_STEPS_PT } from "@/lib/site/chrome.pt";
import type { PublicLang } from "@/lib/site/langs";

const filled = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

const STEPS: Record<PublicLang, string[]> = {
  en: ["A comment comes in", "The reply goes out", "A voice note is understood", "The order is saved"],
  ku: ["کۆمێنتێک دێت", "وەڵام دەنێردرێت", "نامەی دەنگی دەناسرێتەوە", "داواکارییەکە پاشەکەوت دەکرێت"],
  ar: ["يصل تعليق", "يُرسل الرد", "تُفهم الرسالة الصوتية", "يُحفظ الطلب"],
  es: DEMO_STEPS_ES,
  pt: DEMO_STEPS_PT,
};

const youtubeId = (src: string) => {
  try {
    const u = new URL(src);
    if (u.hostname === "youtu.be") return u.pathname.slice(1) || null;
    if (/(^|\.)youtube(-nocookie)?\.com$/.test(u.hostname)) return u.searchParams.get("v") ?? (u.pathname.startsWith("/embed/") ? u.pathname.slice(7) : null);
  } catch {
    /* not a URL */
  }
  return null;
};

export function DemoSlot({ lang, demo = DEMO_VIDEO }: { lang: PublicLang; demo?: DemoVideo }) {
  if (!filled(demo.src) || !/^(https:\/\/|\/(?!\/))/.test(demo.src.trim())) return null;
  const yt = youtubeId(demo.src);
  const caption = demo.captions?.[lang];
  return (
    <section className="site-section site-wrap site-proof-demo" aria-label={filled(caption) ? caption : undefined}>
      {yt ? (
        <iframe className="site-proof-video" src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(yt)}`} title={filled(caption) ? caption : "Demo"} loading="lazy" allowFullScreen />
      ) : (
        <video className="site-proof-video" controls preload="none" poster={filled(demo.poster) ? demo.poster : undefined} src={demo.src} />
      )}
      {filled(caption) && <p className="site-proof-caption">{caption}</p>}
      <ol className="site-proof-steps">
        {STEPS[lang].map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    </section>
  );
}

export function TrustBar({ lang, metrics = TRUST_METRICS }: { lang: PublicLang; metrics?: TrustMetric[] }) {
  const ok = metrics.filter((m) => filled(m.id) && filled(m.value) && filled(m.asOf) && filled(m.label?.[lang]));
  if (ok.length === 0) return null;
  return (
    <section className="site-section site-wrap" aria-label="Gituas in numbers">
      <ul className="site-proof-bar">
        {ok.map((m) => (
          <li key={m.id} className="site-feature">
            <strong>{m.value}</strong>
            <span>{m.label[lang]}</span>
            <small>{m.asOf}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function TestimonialCards({ lang, items = TESTIMONIALS }: { lang: PublicLang; items?: Testimonial[] }) {
  const ok = items.filter((t) => t.permission === true && filled(t.name) && filled(t.role) && filled(t.quote?.[lang]));
  if (ok.length === 0) return null;
  return (
    <section className="site-section site-wrap" aria-label="Customer words">
      <div className="site-features site-proof-quotes">
        {ok.map((t) => (
          <figure key={t.name} className="site-feature site-proof-quote">
            <blockquote>{t.quote[lang]}</blockquote>
            <figcaption>
              {/* eslint-disable-next-line @next/next/no-img-element -- a small owner-supplied avatar, not optimised */}
              {t.avatar ? <img src={t.avatar} alt="" width={40} height={40} loading="lazy" /> : null}
              <span>
                {t.name}, {t.role}
                {filled(t.business) ? `, ${t.business}` : ""}
              </span>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
