import type { ReactNode } from "react";

import type { Lang } from "@/lib/i18n/lang";
import { PARTNER_WORDS, partnerIqd, partnerNum } from "@/lib/i18n/partner-words";
import type { CostKey } from "@/lib/partners/earnings-calc";
import type { PartnerEarnings, SaleRow } from "@/lib/partners/earnings";
import { Ltr } from "./ltr";

/**
 * The commission: half of the profit of every sale. Used by the partner's own page and by the owner's page, so both show the same numbers in the
 * same words. Only anonymous rows ("Shop 3", a plan, a date, amounts) come in; nothing here knows a customer's name, e-mail, phone or shop name.
 * Plain presentation (no hooks, no server code), so a server page and a client page can both render it.
 *
 * The partner's own page shows per sale only: shop number, plan, date, paid, fee, total costs, profit, their share and status. The owner's page
 * (`owner`) also shows the cost parts of each sale and what `saleExtra` adds under it (the "void sale" form).
 */
export function EarningsView({
  lang,
  earnings,
  heading = "h2",
  owner = false,
  saleExtra,
}: {
  lang: Lang;
  earnings: PartnerEarnings;
  heading?: "h2" | "h3";
  owner?: boolean;
  saleExtra?: (s: SaleRow) => ReactNode;
}) {
  const w = PARTNER_WORDS[lang].earn;
  const words = PARTNER_WORDS[lang].dash;
  const n = (v: number) => partnerNum(lang, v);
  const iqd = (v: number) => partnerIqd(lang, v, words);
  const H = heading;
  const t = earnings.totals;
  const basis = { recorded: w.basisRecorded, counted: w.basisCounted, assumed: w.basisAssumed, included: w.basisIncluded } as const;
  const part: Record<CostKey, string> = { ai: w.partAi, pictures: w.partPictures, videos: w.partVideos, voice: w.partVoice, infra: w.partInfra };

  return (
    <section aria-label={w.title}>
      <p className="gm-note" style={{ fontWeight: 600 }}>{w.explain}</p>

      <div className="gm-stats pt-stats" style={{ marginTop: 12 }}>
        <div className="gm-stat" title={w.pendingHint}>
          <b className="pt-money">{iqd(t.pendingIqd)}</b>
          <span>{w.pending}</span>
        </div>
        <div className="gm-stat" title={w.earnedHint}>
          <b className="pt-money">{iqd(t.earnedIqd)}</b>
          <span>{w.earned}</span>
        </div>
        <div className="gm-stat">
          <b className="pt-money">{iqd(t.paidIqd)}</b>
          <span>{w.paidOut}</span>
        </div>
        <div className="gm-stat" title={w.balanceHint}>
          <b className="pt-money">{iqd(t.balanceIqd)}</b>
          <span>{w.balance}</span>
        </div>
      </div>
      <p className="gm-hint">{w.estimateNote}</p>

      <H className="gm-sec">{w.salesTitle}</H>
      {earnings.sales.length === 0 ? (
        <p className="gm-note">{w.salesEmpty}</p>
      ) : (
        <div className="gm-card pt-scroll">
          <table className="pt-table">
            <thead>
              <tr>
                <th scope="col">{w.colShop}</th>
                <th scope="col">{w.colPlan}</th>
                <th scope="col">{w.colDate}</th>
                <th scope="col" className="pt-num">{w.colRevenue}</th>
                <th scope="col" className="pt-num">{w.colFee}</th>
                <th scope="col" className="pt-num">{w.colCosts}</th>
                <th scope="col" className="pt-num">{w.colProfit}</th>
                <th scope="col" className="pt-num">{w.colShare}</th>
                <th scope="col">{w.colStatus}</th>
              </tr>
            </thead>
            <tbody>
              {earnings.sales.map((s, i) => (
                <SaleLine key={`${s.shopNo}-${s.paidOn}-${i}`} s={s} lang={lang} w={w} n={n} iqd={iqd} basis={basis} part={part} owner={owner} extra={saleExtra} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <H className="gm-sec">{w.payoutsTitle}</H>
      {earnings.payouts.length === 0 ? (
        <p className="gm-note">{w.payoutsEmpty}</p>
      ) : (
        <div className="gm-card pt-scroll">
          <table className="pt-table">
            <thead>
              <tr>
                <th scope="col">{w.colPaidOn}</th>
                <th scope="col" className="pt-num">{words.colAmount}</th>
                <th scope="col">{w.colNote}</th>
              </tr>
            </thead>
            <tbody>
              {earnings.payouts.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Ltr>{p.paidOn}</Ltr>
                  </td>
                  <td className="pt-num">{iqd(p.amountIqd)}</td>
                  <td>{p.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SaleLine({
  s,
  lang,
  w,
  n,
  iqd,
  basis,
  part,
  owner,
  extra,
}: {
  owner: boolean;
  extra?: (s: SaleRow) => ReactNode;
  s: SaleRow;
  lang: Lang;
  w: (typeof PARTNER_WORDS)["en"]["earn"];
  n: (v: number) => string;
  iqd: (v: number) => string;
  basis: Record<"recorded" | "counted" | "assumed" | "included", string>;
  part: Record<CostKey, string>;
}) {
  const shop = PARTNER_WORDS[lang].dash.shop(n(s.shopNo));
  return (
    <>
      <tr>
        <td>
          <b>{shop}</b>
        </td>
        <td>{s.label}</td>
        <td>
          <Ltr>{s.paidOn}</Ltr>
        </td>
        <td className="pt-num">{iqd(s.revenueIqd)}</td>
        <td className="pt-num">{iqd(s.feeIqd)}</td>
        <td className="pt-num">{iqd(s.costsIqd)}</td>
        <td className="pt-num">{iqd(s.profitIqd)}</td>
        <td className="pt-num">
          <b>{iqd(s.shareIqd)}</b>
        </td>
        <td>
          <span className={s.status === "earned" ? "gm-badge" : "gm-badge ghost"}>{s.status === "earned" ? w.statusEarned : s.status === "voided" ? w.statusVoided : w.statusPending}</span>
        </td>
      </tr>
      {owner && (
      <tr>
        <td colSpan={9} style={{ paddingTop: 0 }}>
          {s.status === "voided" && <p className="gm-hint" style={{ margin: "0 0 6px" }}>{w.voidedWhy(s.voidReason)}</p>}
          <details>
            <summary className="gm-hint">{w.detailsTitle}</summary>
            <p className="gm-hint" style={{ margin: "6px 0" }}>
              {w.endsOn} <Ltr>{s.endsOn}</Ltr>
              {s.status === "pending" && s.restIqd > 0 ? ` · ${w.restNote(iqd(s.restIqd))}` : ""}
            </p>
            <ul className="gm-hint" style={{ margin: 0, paddingInlineStart: 18 }}>
              {s.parts.map((p) => (
                <li key={p.key}>
                  {part[p.key]}: {iqd(p.iqd)} ({basis[p.basis]})
                </li>
              ))}
            </ul>
          </details>
          {extra?.(s)}
        </td>
      </tr>
      )}
    </>
  );
}
