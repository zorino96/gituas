"use client";

// "Your AI app": three steps that tick themselves, then what Gituas is doing for the person (rules, scheduled posts, this month's
// counts, the connected AI apps). Staff who may not configure read the page and get no buttons.

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";

import { McpConnect } from "@/components/mcp-connect";
import { aiAppWords } from "@/lib/i18n/ai-app-words";
import { useLang, useT } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { CLAUDE_LISTING, MCP_URL } from "@/lib/mcp/connect-links";
import type { CardLine } from "@/lib/chat/types";
import { allTicked, requestsFor, ruleRequest } from "@/lib/workspace/ai-app";
import { ago, kuDate, kuDateTime } from "../format";
import { AccountsCard } from "../settings/accounts-card";
import { cancelScheduledAction } from "../publish/schedule-actions";
import { checkResumeRuleAction, pauseRuleAction, resumeRuleAction } from "./actions";
import type { AiAppData, RuleRow } from "./load";

/** The address of this page, for continuing on a computer. */
const PAGE_URL = `${new URL(MCP_URL).origin}/app/mcp`;

function Copy({ text, label, className = "gm-btn small quiet" }: { text: string; label: string; className?: string }) {
  const w = aiAppWords(useLang());
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        } catch {
          /* clipboard blocked: the text is selectable on screen */
        }
      }}
    >
      {done ? w.copied : label}
    </button>
  );
}

function Step({ n, title, done, children }: { n: string; title: string; done: boolean; children: React.ReactNode }) {
  const w = aiAppWords(useLang());
  return (
    <details className={done ? "gm-card gm-step done" : "gm-card gm-step"} open={!done} data-done={done}>
      <summary>
        <span className="gm-step-num" aria-hidden="true">{done ? <Check size={16} strokeWidth={3} /> : n}</span>
        <b className="kufi">{title}</b>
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
  // Claude's name alone: the list's own word also names the phone app, where adding it is still in beta.
  const connectWords = { ...mcpWords(lang).connect, claude: { ...mcpWords(lang).connect.claude, name: "Claude" } };

  const steps = (
    <>
      <Step n={t.fmt.num(1)} title={w.step1} done={data.ticks.account}>
        <p className="gm-hint">{data.connected.length ? w.step1Connected(names) : w.step1None}</p>
        {data.accounts ? (
          <AccountsCard {...data.accounts} next="/app/mcp" />
        ) : (
          !data.canConfigure && <p className="gm-hint">{w.staffSteps}</p>
        )}
      </Step>

      <Step n={t.fmt.num(2)} title={w.step2} done={data.ticks.added}>
        {data.canConfigure ? (
          <>
            <div className="gm-phone-only">
              <p className="gm-hint">{w.phoneTitle}</p>
              <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
                <a className="gm-btn" href={CLAUDE_LISTING} target="_blank" rel="noopener noreferrer">{w.openClaude}</a>
                <Copy text={MCP_URL} label={w.copyAddress} />
              </div>
              <p className="gm-hint">{w.computer}</p>
              <Copy text={PAGE_URL} label={w.copyLink} />
              <p className="gm-hint">{w.phoneNote}</p>
            </div>
            <McpConnect lang={lang} words={connectWords} btn="gm-btn quiet small" others={w.anotherApp} />
          </>
        ) : (
          <p className="gm-hint">{w.staffSteps}</p>
        )}
        <p className="gm-hint">
          {w.address}: <bdi dir="ltr" className="gm-ltr">{MCP_URL}</bdi>
        </p>
      </Step>

      <Step n={t.fmt.num(3)} title={w.step3} done={data.ticks.used}>
        <p className="gm-hint">{w.step3Hint}</p>
        <ul className="gm-asks">
          {requestsFor(data.connected, lang).map((q) => (
            <li key={q}>
              <span dir="auto">{q}</span>
              {data.canConfigure && <Copy text={q} label={w.copy} />}
            </li>
          ))}
        </ul>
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
  const w = aiAppWords(useLang());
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
      {rule.silent && <p className="gm-note warn">{w.ruleSilent}</p>}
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

export function AiAppView({ data, connected, connectError }: { data: AiAppData; connected?: string; connectError?: string }) {
  const lang = useLang();
  const t = useT();
  const w = aiAppWords(lang);
  const apps = mcpWords(lang).settings;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [cancelError, setCancelError] = useState<string | null>(null);
  const connectErrors: Record<string, string> = { ...t.settings.connectErrors, not_allowed: t.common.notAllowed };
  const platformName = (p: string) => (t.platform as Record<string, string>)[p] ?? p;
  const { plan } = data;

  return (
    <div className="gm-narrow gm-aiapp">
      <h2 className="gm-title kufi">{w.title}</h2>
      <p className="gm-sub">{w.lead}</p>
      <p className="gm-hint">{w.small}</p>
      {connected && <p className="gm-ok">{t.settings.connected}</p>}
      {connectError && <p className="gm-err">{connectErrors[connectError] ?? t.settings.connectFailed}</p>}

      <Steps data={data} />

      {data.rules && (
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
          {data.freeRules && <p className="gm-hint">{w.ruleFreeLimit(t.fmt.num(data.freeRules.posts), t.fmt.num(data.freeRules.days))}</p>}
        </section>
      )}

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

      {data.canConfigure && (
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
    </div>
  );
}
