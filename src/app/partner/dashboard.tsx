import type { Lang } from "@/lib/i18n/lang";
import { PARTNER_WORDS, partnerIqd, partnerNum } from "@/lib/i18n/partner-words";
import type { QrPath } from "@/lib/partners/qr";
import type { PartnerStats } from "@/lib/partners/stats";
import { CopyButton } from "./copy-button";
import { EarningsView } from "./earnings-view";
import { Ltr } from "./ltr";
import { partnerLogoutAction } from "./actions";

/**
 * What a signed-in partner sees. Only counts and anonymous rows ("Shop 1, joined 2026-12-20, paid ...") reach this component: the data layer
 * (src/lib/partners/stats.ts) never reads a customer's name, e-mail, phone, shop or page name.
 */
export function PartnerDashboard({ lang, name, link, qr, stats }: { lang: Lang; name: string; link: string; qr: QrPath; stats: PartnerStats }) {
  const w = PARTNER_WORDS[lang].dash;
  const n = (v: number) => partnerNum(lang, v);
  const iqd = (v: number) => partnerIqd(lang, v, w);
  const months = [...stats.months].reverse();
  const rows = [...stats.rows].reverse();

  return (
    <div className="pt-page">
      <h1 className="gm-title">{w.hello(name)}</h1>
      <p className="gm-sub">{w.intro}</p>

      <section className="gm-card pt-link" aria-labelledby="pt-link-h">
        <div className="pt-link-main">
          <h2 id="pt-link-h" className="pt-h">{w.linkTitle}</h2>
          <p className="gm-hint" style={{ marginTop: 0 }}>{w.linkHint}</p>
          <p className="pt-url">
            <Ltr>{link}</Ltr>
          </p>
          <CopyButton text={link} label={w.copy} doneLabel={w.copied} failLabel={w.copyFailed} />
        </div>
        {qr.path && (
          <svg className="pt-qr" viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label={w.qrAlt} shapeRendering="crispEdges">
            <title>{w.qrTitle}</title>
            <rect width={qr.size} height={qr.size} fill="#fff" />
            <path d={qr.path} fill="#000" />
          </svg>
        )}
      </section>

      <h2 className="gm-sec">{PARTNER_WORDS[lang].earn.title}</h2>
      {stats.earnings ? <EarningsView lang={lang} earnings={stats.earnings} /> : <p className="gm-note warn" role="alert">{PARTNER_WORDS[lang].earn.unavailable}</p>}

      <div className="gm-stats pt-stats" style={{ marginTop: 16 }}>
        <div className="gm-stat">
          <b>{n(stats.clicks)}</b>
          <span>{w.kpiClicks}</span>
        </div>
        <div className="gm-stat">
          <b>{n(stats.signups)}</b>
          <span>{w.kpiSignups}</span>
        </div>
        <div className="gm-stat">
          <b>{n(stats.paidCustomers)}</b>
          <span>{w.kpiPaid}</span>
        </div>
        <div className="gm-stat">
          <b className="pt-money">{iqd(stats.paidIqd)}</b>
          <span>{w.kpiTotal}</span>
        </div>
      </div>
      <p className="gm-hint">{w.visitsNote}</p>

      <h2 className="gm-sec">{w.perPlanTitle}</h2>
      {stats.perPlan.length === 0 ? (
        <p className="gm-note">{w.emptyPlans}</p>
      ) : (
        <div className="gm-card pt-scroll">
          <table className="pt-table">
            <thead>
              <tr>
                <th scope="col">{w.colPlan}</th>
                <th scope="col" className="pt-num">{w.colPayments}</th>
                <th scope="col" className="pt-num">{w.colAmount}</th>
              </tr>
            </thead>
            <tbody>
              {stats.perPlan.map((p) => (
                <tr key={p.label}>
                  <td>{p.label}</td>
                  <td className="pt-num">{n(p.count)}</td>
                  <td className="pt-num">{iqd(p.iqd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2 className="gm-sec">{w.monthsTitle}</h2>
      <div className="gm-card pt-scroll">
        <table className="pt-table">
          <thead>
            <tr>
              <th scope="col">{w.colMonth}</th>
              <th scope="col" className="pt-num">{w.colVisits}</th>
              <th scope="col" className="pt-num">{w.colSignups}</th>
              <th scope="col" className="pt-num">{w.colPaying}</th>
              <th scope="col" className="pt-num">{w.colAmount}</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <td>
                  <Ltr>{m.month}</Ltr>
                </td>
                <td className="pt-num">{n(m.clicks)}</td>
                <td className="pt-num">{n(m.signups)}</td>
                <td className="pt-num">{n(m.paidCustomers)}</td>
                <td className="pt-num">{iqd(m.paidIqd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 className="gm-sec">{w.rowsTitle}</h2>
      {rows.length === 0 ? (
        <p className="gm-note">{w.rowsEmpty}</p>
      ) : (
        <ul className="pt-rows">
          {rows.map((r) => (
            <li key={r.n} className="gm-card pt-row">
              <div className="gm-between">
                <b>{w.shop(n(r.n))}</b>
                {r.paid.length > 0 ? <span className="gm-badge">{w.paidLabel}</span> : <span className="gm-badge ghost">{w.notPaid}</span>}
              </div>
              {r.joined && (
                <p className="gm-hint">
                  {w.joined}: <Ltr>{r.joined}</Ltr>
                </p>
              )}
              {r.paid.map((p, i) => (
                <p key={i} className="pt-paid">
                  {p.label} · {iqd(p.iqd)} · <Ltr>{p.on}</Ltr>
                </p>
              ))}
            </li>
          ))}
        </ul>
      )}

      <p className="gm-note pt-privacy">{w.privacy}</p>
      <form action={partnerLogoutAction} style={{ marginTop: 16 }}>
        <button type="submit" className="gm-btn quiet small">{w.signOut}</button>
      </form>
    </div>
  );
}
