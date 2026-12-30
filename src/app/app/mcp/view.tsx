"use client";

// "Your AI app": three steps that tick themselves, only the first one not done open, then what Gituas is doing for the person (rules,
// scheduled posts, this month's counts, the connected AI apps). Until the steps are done an empty block is only a link, so a new
// shop sees one thing to do. Staff who may not configure read the page and get no buttons.

import { Fragment, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";

import { McpConnect } from "@/components/mcp-connect";
import { aiAppWords } from "@/lib/i18n/ai-app-words";
import { BOT_FIX } from "@/lib/i18n/bot-fix-words";
import { useLang, useT } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { CLAUDE_LISTING, MCP_URL } from "@/lib/mcp/connect-links";
import { connectNotice } from "@/lib/oauth/notice";
import type { CardLine } from "@/lib/chat/types";
import { allTicked, requestsFor, ruleRequest } from "@/lib/workspace/ai-app";
import { sectionAllowed } from "@/lib/workspace/team-ui";
import { ago, kuDate, kuDateTime } from "../format";
import { AccountsCard } from "../settings/accounts-card";
import { cancelScheduledAction } from "../publish/schedule-actions";
import { checkResumeRuleAction, pauseRuleAction, resumeRuleAction } from "./actions";
import type { AiAppData, RuleRow } from "./load";
import { useRole } from "../role-context";

/** The address of this page, for continuing on a computer. */
const PAGE_URL = `${new URL(MCP_URL).origin}/app/mcp`;

/** `show`: where the text is not on screen, it is written out when the clipboard is blocked. */
function Copy({ text, label, copied, className = "gm-btn small quiet", show = false }: { text: string; label: string; copied?: string; className?: string; show?: boolean }) {
  const w = aiAppWords(useLang());
  const [state, setState] = useState<"idle" | "done" | "blocked">("idle");
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setState("done");
            setTimeout(() => setState("idle"), copied ? 6000 : 2000);
          } catch {
            /* clipboard blocked: the text is selectable on screen */
            setState("blocked");
          }
        }}
      >
        <span aria-live="polite">{state === "done" ? (copied ?? w.copied) : label}</span>
      </button>
      {show && state === "blocked" && <bdi dir="ltr" className="gm-ltr">{text}</bdi>}
    </>
  );
}

/** One line until it is tapped; only the current step starts open. React leaves a tapped line as it is when the page is read again. */
function Step({ n, title, done, current, detail, children }: { n: string; title: string; done: boolean; current: boolean; detail?: string; children: React.ReactNode }) {
  const w = aiAppWords(useLang());
  return (
    <details className={done ? "gm-card gm-step done" : "gm-card gm-step"} open={current} data-done={done}>
      <summary>
        <span className="gm-step-num" aria-hidden="true">{done ? <Check size={16} strokeWidth={3} /> : n}</span>
        <span className="gm-step-title">
          <b className="kufi">{title}</b>
          {done && detail && <small>{detail}</small>}
        </span>
        <span className={done ? "gm-badge" : "gm-badge ghost"}>{done ? w.done : w.todo}</span>
      </summary>
      <div className="gm-step-body">{children}</div>
    </details>
  );
}

function Steps({ data }: { data: AiAppData }) {
  const lang = useLang();
  const t = useT();
  const w = aiAppWords(lang);
  const router = useRouter();
  const all = allTicked(data.ticks);
  // The ticks fill by themselves: coming back from Claude (or another tab) reads the page again.
  useEffect(() => {
    if (all) return;
    const look = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [all, router]);

  const names = data.connected.map((p) => (p === "WA" ? t.wa.nav : t.platform[p])).join(t.fmt.listSep);
  const aiNames = [...new Set(data.apps.map((a) => a.name))].join(t.fmt.listSep);
  // Claude's name alone: the list's own word also names the phone app, where adding it is still in beta.
  const connectWords = { ...mcpWords(lang).connect, claude: { ...mcpWords(lang).connect.claude, name: "Claude" } };
  const { account, added, used } = data.ticks;
  const current = !account ? 1 : !added ? 2 : !used ? 3 : 0;
  const asks = requestsFor(data.connected, lang);
  const ask = (q: string) => (
    <li key={q}>
      <span dir="auto">{q}</span>
      {data.canConfigure && <Copy text={q} label={w.copy} />}
    </li>
  );

  const steps = (
    <>
      <Step n={t.fmt.num(1)} title={w.step1} done={account} current={current === 1} detail={names && w.step1Connected(names)}>
        {data.accounts ? (
          <AccountsCard {...data.accounts} next="/app/mcp" more={w.moreAccounts} />
        ) : (
          !data.canConfigure && <p className="gm-hint">{w.staffSteps}</p>
        )}
      </Step>

      <Step n={t.fmt.num(2)} title={w.step2} done={added} current={current === 2} detail={aiNames && w.step1Connected(aiNames)}>
        {data.canConfigure ? (
          <>
            <div className="gm-phone-only">
              <a className="gm-btn" href={CLAUDE_LISTING} target="_blank" rel="noopener noreferrer">{w.openClaude}</a>
              <ol className="gm-howto">
                {w.claudeSteps.map((line, i) => (
                  <li key={line}>
                    <span aria-hidden="true">{t.fmt.num(i + 1)}.</span>
                    <span>{line}</span>
                  </li>
                ))}
              </ol>
              <Copy text={PAGE_URL} label={w.onComputer} copied={w.linkCopied} className="gm-linkbtn gm-quietline" show />
            </div>
            <div className="gm-desk-only">
              <McpConnect lang={lang} words={connectWords} btn="gm-btn quiet small" others={w.anotherApp} />
              <p className="gm-hint">
                {w.address}: <bdi dir="ltr" className="gm-ltr">{MCP_URL}</bdi>
              </p>
            </div>
          </>
        ) : (
          <p className="gm-hint">{w.staffSteps}</p>
        )}
      </Step>

      <Step n={t.fmt.num(3)} title={w.step3} done={used} current={current === 3}>
        <p className="gm-hint">{w.step3Hint}</p>
        <ul className="gm-asks">{asks.slice(0, 3).map(ask)}</ul>
        <details className="gm-more">
          <summary>{w.moreIdeas}</summary>
          <ul className="gm-asks">{asks.slice(3).map(ask)}</ul>
        </details>
      </Step>
    </>
  );

  if (all) {
    return (
      <details className="gm-card gm-step done gm-steps" data-done="true">
        <summary>
          <span className="gm-step-num" aria-hidden="true"><Check size={16} strokeWidth={3} /></span>
          <b>{w.allDone}</b>
        </summary>
        <div className="gm-step-body">{steps}</div>
      </details>
    );
  }
  return (
    <section aria-label={w.stepsTitle} className="gm-steps">
      <p className="gm-sec">{w.stepsTitle}</p>
      {steps}
    </section>
  );
}

function Rule({ rule, canConfigure }: { rule: RuleRow; canConfigure: boolean }) {
  const t = useT();
  const lang = useLang();
  const w = aiAppWords(lang);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [card, setCard] = useState<CardLine[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = (action: typeof pauseRuleAction) =>
    start(async () => {
      setError(null);
      const r = await action(rule.id).catch(() => ({ ok: false as const, error: w.failed }));
      if (r.ok) {
        setCard(null);
        router.refresh();
      } else setError(r.error);
    });

  return (
    <div className="gm-card">
      <div className="gm-between">
        <b dir="auto">{rule.name}</b>
        <span className={rule.state === "on" ? "gm-badge" : "gm-badge warn"}>{rule.state === "on" ? w.ruleOn : rule.state === "auto" ? w.ruleAutoPaused : w.rulePaused}</span>
      </div>
      {rule.shop && <p className="gm-hint" dir="auto">{rule.shop}</p>}
      <p className="gm-text" dir="auto">{rule.sentence}</p>
      <p className="gm-hint">{w.ruleRuns(t.fmt.num(rule.runs))}</p>
      {rule.stoppedOn ? <p className="gm-note warn">{BOT_FIX[lang].ruleStopped(rule.stoppedOn)}</p> : rule.silent && <p className="gm-note warn">{w.ruleSilent}</p>}
      {canConfigure && !card && (
        <button
          type="button"
          className="gm-btn small quiet"
          disabled={pending}
          onClick={() => {
            if (rule.state === "on") return act(pauseRuleAction);
            start(async () => {
              setError(null);
              const r = await checkResumeRuleAction(rule.id).catch(() => ({ ok: false as const, error: w.failed }));
              if (r.ok) setCard(r.lines);
              else setError(r.error);
            });
          }}
        >
          {rule.state === "on" ? w.pause : w.resume}
        </button>
      )}
      {canConfigure && card && (
        <div className="gm-note">
          <b>{w.beforeResume}</b>
          {card.map((l, i) => (
            <p key={i} style={{ margin: "4px 0 0" }} dir="auto">
              {l.label}: {l.value}
            </p>
          ))}
          <div className="gm-row" style={{ gap: 8, marginTop: 10 }}>
            <button type="button" className="gm-btn small" disabled={pending} onClick={() => act(resumeRuleAction)}>{w.switchOn}</button>
            <button type="button" className="gm-btn small quiet" disabled={pending} onClick={() => setCard(null)}>{w.notNow}</button>
          </div>
        </div>
      )}
      {error && <p className="gm-err" role="alert">{error}</p>}
    </div>
  );
}

/** A sentence to say to Claude, with its Copy button for those who may act on it. */
function Say({ text, canCopy }: { text: string; canCopy: boolean }) {
  const w = aiAppWords(useLang());
  return (
    <ul className="gm-asks">
      <li>
        <span dir="auto">{text}</span>
        {canCopy && <Copy text={text} label={w.copy} />}
      </li>
    </ul>
  );
}

export function AiAppView({ data, connected, connectError, notes }: { data: AiAppData; connected?: string; connectError?: string; /** What a connect did not give (connect/gap-notes.tsx). */ notes?: React.ReactNode }) {
  const lang = useLang();
  const t = useT();
  const w = aiAppWords(lang);
  const apps = mcpWords(lang).settings;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [cancelError, setCancelError] = useState<string | null>(null);
  const platformName = (p: string) => (t.platform as Record<string, string>)[p] ?? p;
  const role = useRole();
  const { plan } = data;
  // Until the three steps are done a block is shown only when it holds something; the empty ones share one line of links.
  const all = allTicked(data.ticks);
  const counted = !!plan?.buckets && Object.values(plan.buckets).some((b) => b.used > 0);
  const showRules = !!data.rules && (all || data.rules.length > 0);
  const showScheduled = all || data.scheduled.length > 0;
  const showMonth = all || !!plan?.unlimited || counted;
  const showApps = data.canConfigure && (all || data.apps.length > 0);
  // Standing rules have no page of their own: the closest is Auto replies, and the link says so.
  const elsewhere = (
    [
      [!!data.rules && !showRules, "/app/automation", t.nav.automation],
      [!showScheduled, "/app/publish", w.scheduledTitle],
      [!showMonth && data.canBill, "/app/billing", w.monthTitle],
      [data.canConfigure && !showApps, "/app/settings", apps.connectedApps],
    ] as const
  ).filter(([empty, href]) => empty && sectionAllowed(role, href));

  return (
    <div className="gm-narrow gm-aiapp">
      <h2 className="gm-title kufi">{w.title}</h2>
      <p className="gm-sub">{w.lead}</p>
      <p className="gm-hint">{w.small}</p>
      {connected && <p className="gm-ok">{t.settings.connected}</p>}
      {connectError && <p className="gm-err">{connectNotice(connectError, lang, t)?.text}</p>}
      {notes}

      <Steps data={data} />

      {showRules && data.rules && (
        <section aria-label={w.rulesTitle}>
          <p className="gm-sec">{w.rulesTitle}</p>
          {data.testMode && data.rules.length > 0 && <p className="gm-note warn">{w.ruleTest}</p>}
          {data.rules.length === 0 ? (
            <div className="gm-card">
              <p className="gm-hint">{w.rulesNone}</p>
              <Say text={ruleRequest(data.connected, lang)} canCopy={data.canConfigure} />
              <p className="gm-hint">{w.rulesWhere}</p>
            </div>
          ) : (
            data.rules.map((r) => <Rule key={r.id} rule={r} canConfigure={data.canConfigure} />)
          )}
          {all && data.rules.length > 0 && data.canConfigure && (
            <div className="gm-card">
              <p className="gm-hint">{w.ruleAnother}</p>
              <Say text={ruleRequest(data.connected, lang)} canCopy />
            </div>
          )}
          {data.freeRules && <p className="gm-hint">{w.ruleFreeLimit(t.fmt.num(data.freeRules.posts), t.fmt.num(data.freeRules.days))}</p>}
        </section>
      )}

      {showScheduled && (
        <section aria-label={w.scheduledTitle}>
          <p className="gm-sec">{w.scheduledTitle}</p>
          {data.scheduled.length === 0 ? (
            <div className="gm-card">
              <p className="gm-hint">{w.scheduledNone}</p>
              <Say text={w.scheduledSay} canCopy={data.canConfigure} />
            </div>
          ) : (
            <div className="gm-card">
              {data.scheduled.map((p) => (
                <div key={p.id} className="gm-target" style={{ alignItems: "flex-start" }}>
                  <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                    <p dir="auto">{p.surface === "STORY" ? t.publish.storyBadge : p.caption || "—"}</p>
                    <small>{kuDateTime(p.runAt, t, data.zone)} · {p.targets.map(platformName).join(t.fmt.listSep)}</small>
                  </div>
                  {p.status === "PENDING" ? (
                    data.canConfigure && (
                      <button
                        type="button"
                        className="gm-btn small quiet"
                        disabled={pending}
                        onClick={() => {
                          if (!window.confirm(w.cancelAsk)) return;
                          start(async () => {
                            setCancelError(null);
                            const r = await cancelScheduledAction(p.id).catch(() => ({ ok: false as const, error: w.failed }));
                            if (!r.ok) setCancelError(r.error);
                            router.refresh();
                          });
                        }}
                      >
                        {w.cancel}
                      </button>
                    )
                  ) : (
                    <span className={p.status === "FAILED" ? "gm-badge warn" : "gm-badge"}>{p.status === "FAILED" ? w.postFailed : w.sending}</span>
                  )}
                </div>
              ))}
            </div>
          )}
          {cancelError && <p className="gm-err">{cancelError}</p>}
        </section>
      )}

      {showMonth && (
        <section aria-label={w.monthTitle}>
          <p className="gm-sec">{w.monthTitle}</p>
          <div className="gm-card">
            {!plan && <p className="gm-hint">{w.planUnreadable}</p>}
            {plan?.unlimited && (
              <>
                <p><bdi>{w.noMonthly(plan.plan)}</bdi></p>
                {plan.paidUntil && <p className="gm-hint">{w.until(kuDate(`${plan.paidUntil}T12:00:00+03:00`, t))}</p>}
              </>
            )}
            {plan?.buckets && (
              <>
                {(
                  [
                    [w.posts, plan.buckets.post],
                    [w.replies, plan.buckets.reply],
                    [w.messages, plan.buckets.message],
                  ] as const
                ).map(([label, b]) => (
                  <div key={label} className="gm-between">
                    <span>{label}</span>
                    <b>{w.of(t.fmt.num(b.used), t.fmt.num(b.limit))}</b>
                  </div>
                ))}
                {plan.restartsOn && <p className="gm-hint">{w.restarts(kuDate(`${plan.restartsOn}T12:00:00+03:00`, t))}</p>}
                {data.canBill ? (
                  <Link href="/app/billing" className="gm-btn small">{w.seeMcp}</Link>
                ) : (
                  <p className="gm-hint">{w.ownerPays}</p>
                )}
              </>
            )}
          </div>
        </section>
      )}

      {showApps && (
        <section aria-label={apps.connectedApps}>
          <p className="gm-sec">{apps.connectedApps}</p>
          <div className="gm-card">
            {data.apps.length === 0 && <p className="gm-hint">{apps.none}</p>}
            {data.apps.map((a) => (
              <div key={a.clientId} className="gm-between">
                <bdi>{a.name}</bdi>
                <span className="gm-hint">{a.lastUsedAt ? apps.lastUsed(ago(a.lastUsedAt, t)) : apps.neverUsed}</span>
              </div>
            ))}
            {data.apps.length > 0 && <Link href="/app/settings" className="gm-link">{w.manageApps}</Link>}
          </div>
        </section>
      )}

      {elsewhere.length > 0 && (
        <p className="gm-hint gm-elsewhere">
          {w.alsoHere}{" "}
          {elsewhere.map(([, href, label], i) => (
            <Fragment key={href}>
              {i > 0 && " · "}
              <Link href={href} className="gm-link">{label}</Link>
            </Fragment>
          ))}
        </p>
      )}
    </div>
  );
}
