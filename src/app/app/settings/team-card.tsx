"use client";

// Settings > Team: who is in the workspace, their role and last activity; invite by e-mail or by a link to copy; change a role, remove,
// hand the workspace over, leave. Every button only asks: the server actions check the role again. Answers are CODES, worded here.

import { useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { LANGS, type Lang } from "@/lib/i18n/lang";
import { teamWords, type TeamWords } from "@/lib/i18n/team-words";
import type { Role } from "@/lib/workspace/roles";
import type { TeamMemberView, TeamView } from "@/lib/workspace/team-view";
import { activityOf, ASSIGNABLE, daysLeft, errorKey, roleKey, whatsappShareUrl } from "@/lib/workspace/team-ui";
import { changeRoleAction, inviteMemberAction, leaveWorkspaceAction, removeMemberAction, revokeInviteAction, teamAction, transferOwnershipAction } from "./team-actions";

type Ask = { kind: "remove" | "transfer" | "leave"; userId: string } | null;
type Made = { link: string; emailSent: boolean; email: string; expiresAt: string };
type Out = { ok: true } | { ok: false; error: string };

function lastActive(iso: string | null, w: TeamWords): string {
  const a = activityOf(iso, Date.now());
  return a.kind === "never" ? w.lastActive.never : a.kind === "now" ? w.lastActive.now : `${w.lastActivePrefix}: ${w.lastActive[a.kind](a.n)}`;
}

export function TeamCard({ initial, workspaceName }: { initial: TeamView; workspaceName: string }) {
  const lang = useLang();
  const w = teamWords(lang);
  const [team, setTeam] = useState<TeamView>(initial);
  const [ask, setAsk] = useState<Ask>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  // The invite form.
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"MEMBER" | "ADMIN">("MEMBER");
  const [mailLang, setMailLang] = useState<Lang>(lang);
  const [made, setMade] = useState<Made | null>(null);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);

  const say = (ok: boolean, text: string) => setMessage({ ok, text });
  const fail = (code: unknown) => say(false, w.errors[errorKey(code)]);

  async function reload() {
    const r = await teamAction();
    if (r.ok) setTeam(r.team);
  }

  function run(job: () => Promise<Out>, okText: string, after?: () => void) {
    setMessage(null);
    start(async () => {
      const r = await job();
      if (!r.ok) return fail(r.error);
      setAsk(null);
      say(true, okText);
      after?.();
      await reload();
    });
  }

  function invite(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setMade(null);
    setCopied(null);
    start(async () => {
      const r = await inviteMemberAction({ email: email.trim() || undefined, role, lang: mailLang });
      if (!r.ok) return fail(r.error);
      setMade({ link: r.link, emailSent: r.emailSent, email: email.trim(), expiresAt: r.expiresAt });
      setEmail("");
      await reload();
    });
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }

  function leave() {
    setMessage(null);
    start(async () => {
      const r = await leaveWorkspaceAction();
      if (!r.ok) return fail(r.error);
      window.location.assign("/app");
    });
  }

  const roleName = (r: Role) => w.roles[roleKey(r)];
  const asking = (kind: "remove" | "transfer" | "leave", userId: string) => ask?.kind === kind && ask.userId === userId;

  function member(m: TeamMemberView) {
    const name = m.name?.trim() || m.email || "";
    return (
      <li key={m.userId} className="gm-card" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="gm-row" style={{ flexWrap: "wrap", gap: 8 }}>
          <b style={{ minWidth: 0, overflowWrap: "anywhere" }}>
            <bdi>{name}</bdi>
          </b>
          {m.isYou && <span className="gm-badge ghost">{w.you}</span>}
          <span className={`gm-badge${m.role === "MEMBER" ? " ghost" : ""}`}>{roleName(m.role)}</span>
        </div>
        {m.email && m.email !== name && (
          <small className="gm-ltr" dir="ltr" style={{ textAlign: "start", overflowWrap: "anywhere" }}>
            {m.email}
          </small>
        )}
        <small className="gm-hint" style={{ margin: 0 }}>
          {lastActive(m.lastActiveAt, w)}
        </small>
        {(m.canChangeRole || m.canRemove || m.canTransfer) && (
          <div className="gm-row" style={{ flexWrap: "wrap", gap: 8 }}>
            {m.canChangeRole && (
              <select
                className="gm-input"
                style={{ width: "auto", minWidth: 130 }}
                aria-label={`${w.changeRole}: ${name}`}
                value={m.role === "ADMIN" ? "ADMIN" : "MEMBER"}
                disabled={pending}
                onChange={(e) => run(() => changeRoleAction(m.userId, e.target.value), w.done)}
              >
                {ASSIGNABLE.map((r) => (
                  <option key={r} value={r}>
                    {roleName(r)}
                  </option>
                ))}
              </select>
            )}
            {m.canTransfer && (
              <button type="button" className="gm-btn quiet small" disabled={pending} onClick={() => setAsk({ kind: "transfer", userId: m.userId })}>
                {w.transfer}
              </button>
            )}
            {m.canRemove && (
              <button type="button" className="gm-btn quiet small" disabled={pending} onClick={() => setAsk({ kind: "remove", userId: m.userId })}>
                {w.remove}
              </button>
            )}
          </div>
        )}
        {(asking("remove", m.userId) || asking("transfer", m.userId)) && (
          <div role="alert" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <p className="gm-err" style={{ margin: 0 }}>
              {asking("remove", m.userId) ? w.removeAsk(name) : w.transferAsk(name)}
            </p>
            <div className="gm-row" style={{ flexWrap: "wrap", gap: 8 }}>
              <button
                type="button"
                className="gm-btn small"
                disabled={pending}
                onClick={() => (ask?.kind === "transfer" ? run(() => transferOwnershipAction(m.userId), w.done) : run(() => removeMemberAction(m.userId), w.done))}
              >
                {pending ? w.working : w.confirm}
              </button>
              <button type="button" className="gm-btn quiet small" disabled={pending} onClick={() => setAsk(null)}>
                {w.cancel}
              </button>
            </div>
          </div>
        )}
      </li>
    );
  }

  const you = team.members.find((m) => m.isYou);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="gm-card">
        <p style={{ margin: 0 }}>{w.intro}</p>
        <ul style={{ margin: "10px 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }}>
          {(["owner", "admin", "staff"] as const).map((k) => (
            <li key={k} className="gm-hint" style={{ margin: 0 }}>
              <b>{w.roles[k]}</b>: {w.roleHelp[k]}
            </li>
          ))}
        </ul>
      </div>

      <b className="kufi">{w.membersTitle}</b>
      <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>{team.members.map(member)}</ul>

      {team.canManage ? (
        <>
          <form className="gm-card" onSubmit={invite} noValidate style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <b className="kufi">{w.inviteTitle}</b>
            <div className="gm-field">
              <label htmlFor="team-email">{w.emailLabel}</label>
              <input
                id="team-email"
                type="email"
                className="gm-input gm-ltr"
                dir="ltr"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={254}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
              />
              <p className="gm-hint">{w.emailHelp}</p>
            </div>
            <div className="gm-field">
              <label htmlFor="team-role">{w.roleLabel}</label>
              <select id="team-role" className="gm-input" value={role} onChange={(e) => setRole(e.target.value === "ADMIN" ? "ADMIN" : "MEMBER")}>
                {ASSIGNABLE.map((r) => (
                  <option key={r} value={r}>
                    {roleName(r)}
                  </option>
                ))}
              </select>
              <p className="gm-hint">{w.roleHelp[roleKey(role)]}</p>
            </div>
            {email.trim() && (
              <div className="gm-field">
                <label htmlFor="team-lang">{w.emailLang}</label>
                <select id="team-lang" className="gm-input" value={mailLang} onChange={(e) => setMailLang(LANGS.find((l) => l.lang === e.target.value)?.lang ?? lang)}>
                  {LANGS.map((l) => (
                    <option key={l.lang} value={l.lang}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <button type="submit" className="gm-btn" disabled={pending}>
                {pending ? w.working : email.trim() ? w.createWithEmail : w.createLink}
              </button>
            </div>
          </form>

          {made && (
            <div className="gm-card" role="status" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <b className="kufi">{w.linkReady}</b>
              {made.email && <p className={made.emailSent ? "gm-ok" : "gm-err"} style={{ margin: 0 }}>{made.emailSent ? w.emailSent(made.email) : w.emailNotSent}</p>}
              <div className="gm-field">
                <label htmlFor="team-link">{w.linkLabel}</label>
                <input id="team-link" className="gm-input gm-ltr" dir="ltr" readOnly value={made.link} onFocus={(e) => e.currentTarget.select()} />
              </div>
              <div className="gm-row" style={{ flexWrap: "wrap", gap: 8 }}>
                <button type="button" className="gm-btn" onClick={() => copy(made.link)}>
                  {copied === "yes" ? w.copied : w.copy}
                </button>
                <a className="gm-btn quiet" href={whatsappShareUrl(w.shareText(workspaceName), made.link)} target="_blank" rel="noreferrer">
                  {w.shareWhatsApp}
                </a>
              </div>
              {copied === "no" && <p className="gm-err" style={{ margin: 0 }}>{w.copyFailed}</p>}
              <p className="gm-hint" style={{ margin: 0 }}>
                {w.linkOnce} {w.validDays(daysLeft(made.expiresAt, Date.now()))}
              </p>
            </div>
          )}

          <b className="kufi">{w.pendingTitle}</b>
          {team.invites.length === 0 ? (
            <p className="gm-hint" style={{ margin: 0 }}>{w.pendingNone}</p>
          ) : (
            <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
              {team.invites.map((v) => (
                <li key={v.id} className="gm-card gm-row" style={{ padding: 12, flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
                  <div style={{ minWidth: 0 }}>
                    <b style={{ overflowWrap: "anywhere" }} dir={v.email ? "ltr" : undefined}>
                      {v.email ?? w.anyone}
                    </b>
                    <div className="gm-hint" style={{ margin: 0 }}>
                      {roleName(v.role)} · {w.expiresIn(daysLeft(v.expiresAt, Date.now()))}
                    </div>
                  </div>
                  <button type="button" className="gm-btn quiet small" disabled={pending} onClick={() => run(() => revokeInviteAction(v.id), w.revokeDone)}>
                    {w.revoke}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="gm-hint" style={{ margin: 0 }}>{w.staffNote}</p>
      )}

      {message && (
        <p className={message.ok ? "gm-ok" : "gm-err"} role={message.ok ? "status" : "alert"} style={{ margin: 0 }}>
          {message.text}
        </p>
      )}

      {you && (
        <div className="gm-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {team.canLeave ? (
            asking("leave", you.userId) ? (
              <div role="alert" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <p className="gm-err" style={{ margin: 0 }}>{w.leaveAsk}</p>
                <div className="gm-row" style={{ flexWrap: "wrap", gap: 8 }}>
                  <button type="button" className="gm-btn small" disabled={pending} onClick={leave}>
                    {pending ? w.working : w.confirm}
                  </button>
                  <button type="button" className="gm-btn quiet small" disabled={pending} onClick={() => setAsk(null)}>
                    {w.cancel}
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <button type="button" className="gm-btn quiet" disabled={pending} onClick={() => setAsk({ kind: "leave", userId: you.userId })}>
                  {w.leave}
                </button>
              </div>
            )
          ) : (
            <p className="gm-hint" style={{ margin: 0 }}>{w.leaveHelp}</p>
          )}
        </div>
      )}
    </div>
  );
}
