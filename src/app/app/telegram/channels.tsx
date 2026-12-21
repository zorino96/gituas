"use client";

import { useEffect, useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { telegramChannelsWords, type ChannelsWords } from "@/lib/i18n/telegram-channels";
import {
  addChannelAction,
  listChannelsAction,
  refreshChannelAction,
  removeChannelAction,
  sendPollAction,
  setChannelAutopostAction,
  testPostAction,
  type ChannelView,
} from "./channels-actions";
import { Ltr } from "./ltr";

const POLL_MAX_OPTIONS = 12;

type Note = { ok: boolean; text: string; link?: string | null };

function trendWords(w: ChannelsWords, c: ChannelView): string {
  if (c.trend.length < 2) return w.row.trendNone;
  const delta = c.trend[c.trend.length - 1].members - c.trend[0].members;
  return delta > 0 ? w.row.trendUp(delta) : delta < 0 ? w.row.trendDown(delta) : w.row.trendFlat;
}

function PollForm({ w, id, onNote }: { w: ChannelsWords; id: string; onNote: (n: Note) => void }) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <button type="button" className="gm-btn quiet small" onClick={() => setOpen(true)}>
        {w.poll.title}
      </button>
    );
  }
  const setOption = (i: number, v: string) => setOptions((o) => o.map((x, j) => (j === i ? v : x)));
  const send = () =>
    start(async () => {
      const r = await sendPollAction(id, { question, options });
      if (r.ok) {
        onNote({ ok: true, text: w.poll.sent, link: r.link });
        setQuestion("");
        setOptions(["", ""]);
        setOpen(false);
      } else onNote({ ok: false, text: r.error });
    });

  return (
    <div className="gm-field" style={{ marginTop: 8 }}>
      <label>{w.poll.title}</label>
      <p className="gm-hint">{w.poll.hint}</p>
      <input
        className="gm-input"
        dir="auto"
        maxLength={300}
        placeholder={w.poll.question}
        aria-label={w.poll.question}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
      />
      {options.map((o, i) => (
        <div key={i} className="gm-row" style={{ gap: 8, marginTop: 6 }}>
          <input
            className="gm-input"
            dir="auto"
            maxLength={100}
            placeholder={w.poll.option(i + 1)}
            aria-label={w.poll.option(i + 1)}
            value={o}
            onChange={(e) => setOption(i, e.target.value)}
          />
          {options.length > 2 && (
            <button type="button" className="gm-btn quiet small" onClick={() => setOptions((x) => x.filter((_, j) => j !== i))}>
              {w.poll.removeOption}
            </button>
          )}
        </div>
      ))}
      <div className="gm-row" style={{ gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        {options.length < POLL_MAX_OPTIONS && (
          <button type="button" className="gm-btn quiet small" onClick={() => setOptions((x) => [...x, ""])}>
            {w.poll.addOption}
          </button>
        )}
        <button type="button" className="gm-btn small" disabled={pending} onClick={send}>
          {pending ? w.poll.sending : w.poll.send}
        </button>
      </div>
    </div>
  );
}

function ChannelItem({
  w,
  c,
  onChange,
  onGone,
  onNote,
}: {
  w: ChannelsWords;
  c: ChannelView;
  onChange: (c: ChannelView) => void;
  onGone: (id: string) => void;
  onNote: (n: Note) => void;
}) {
  const [pending, start] = useTransition();
  const name = c.title || (c.username ? `@${c.username}` : c.chatId);

  const refresh = () =>
    start(async () => {
      const r = await refreshChannelAction(c.id);
      if (r.ok) {
        onChange(r.channel);
        onNote({ ok: true, text: w.refreshed });
      } else onNote({ ok: false, text: r.error });
    });
  const remove = () => {
    if (!window.confirm(w.removeConfirm)) return;
    start(async () => {
      const r = await removeChannelAction(c.id);
      if (r.ok) {
        onGone(c.id);
        onNote({ ok: true, text: w.removed });
      } else onNote({ ok: false, text: r.error });
    });
  };
  const autopost = (on: boolean) =>
    start(async () => {
      const r = await setChannelAutopostAction(c.id, on);
      if (r.ok) onChange({ ...c, autopost: on });
      else onNote({ ok: false, text: r.error });
    });
  const test = () =>
    start(async () => {
      const r = await testPostAction(c.id);
      onNote(r.ok ? { ok: true, text: w.test.sent, link: r.link } : { ok: false, text: r.error });
    });

  return (
    <div className="gm-card" style={{ marginTop: 12 }}>
      <div className="gm-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <strong dir="auto">{name}</strong>
        <span className="gm-hint">{w.row.kind[c.kind as keyof ChannelsWords["row"]["kind"]] ?? w.row.kind.channel}</span>
        <span className={c.canPost ? "gm-chip ok" : "gm-chip warn"}>{c.canPost ? w.status.ok : w.status.notAdmin}</span>
        {c.username && (
          <a className="gm-btn quiet small" href={`https://t.me/${c.username}`} target="_blank" rel="noopener noreferrer">
            <bdi dir="ltr">@{c.username}</bdi>
          </a>
        )}
      </div>
      <p className="gm-hint">
        {c.members == null ? w.row.membersUnknown : w.row.members(c.members)} · {trendWords(w, c)}
      </p>

      {!c.canPost && (
        <div className="gm-field">
          <label>{w.fix.title}</label>
          <ol className="gm-hint">
            <li><Ltr text={w.fix.one} /></li>
            <li><Ltr text={w.fix.two} /></li>
            <li><Ltr text={w.fix.three} /></li>
          </ol>
        </div>
      )}

      <div className="gm-field">
        <label>
          <input type="checkbox" checked={c.autopost} disabled={pending || (!c.canPost && !c.autopost)} onChange={(e) => autopost(e.target.checked)} /> {w.autopost.label}
        </label>
        <p className="gm-hint">{c.canPost ? w.autopost.hint : w.autopost.needsAdmin}</p>
      </div>

      <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="gm-btn quiet small" disabled={pending} onClick={refresh}>
          {pending ? w.refreshing : w.refresh}
        </button>
        {c.canPost && (
          <button type="button" className="gm-btn quiet small" disabled={pending} onClick={test}>
            {pending ? w.test.sending : w.test.button}
          </button>
        )}
        {c.canPost && <PollForm w={w} id={c.id} onNote={onNote} />}
        <button type="button" className="gm-btn quiet small" disabled={pending} onClick={remove}>
          {w.remove}
        </button>
      </div>
    </div>
  );
}

/** The Channels card: list, add, status, members, autopilot switch, test post and poll. Loads its own data. */
export function ChannelsCard() {
  const w = telegramChannelsWords(useLang());
  const [channels, setChannels] = useState<ChannelView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ref, setRef] = useState("");
  const [note, setNote] = useState<Note | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let live = true;
    void listChannelsAction().then((r) => {
      if (!live) return;
      if (r.ok) setChannels(r.channels);
      else setError(r.error === "off" ? w.loadFailed : r.error);
    });
    return () => {
      live = false;
    };
  }, [w.loadFailed]);

  if (error) return <div className="gm-card"><h2>{w.title}</h2><p className="gm-err">{error}</p></div>;
  if (!channels) return <div className="gm-card"><h2>{w.title}</h2><p className="gm-hint">{w.loading}</p></div>;

  const add = () =>
    start(async () => {
      const r = await addChannelAction(ref);
      if (r.ok) {
        setChannels((list) => [...(list ?? []).filter((x) => x.id !== r.channel.id), r.channel]);
        setRef("");
        setNote({ ok: true, text: w.add.added });
      } else setNote({ ok: false, text: r.error });
    });

  return (
    <div className="gm-card">
      <h2>{w.title}</h2>
      <p className="gm-hint">{w.intro}</p>

      {channels.length === 0 && <p className="gm-hint">{w.empty}</p>}
      {channels.map((c) => (
        <ChannelItem
          key={c.id}
          w={w}
          c={c}
          onChange={(n) => setChannels((list) => (list ?? []).map((x) => (x.id === n.id ? n : x)))}
          onGone={(id) => setChannels((list) => (list ?? []).filter((x) => x.id !== id))}
          onNote={setNote}
        />
      ))}

      <div className="gm-field" style={{ marginTop: 12 }}>
        <label htmlFor="tgc-ref">{w.add.label}</label>
        <div className="gm-row" style={{ gap: 8, flexWrap: "wrap" }}>
          <input
            id="tgc-ref"
            className="gm-input"
            dir="ltr"
            style={{ flex: 1, minWidth: 0 }}
            placeholder={w.add.placeholder}
            value={ref}
            onChange={(e) => setRef(e.target.value)}
          />
          <button type="button" className="gm-btn" disabled={pending || !ref.trim()} onClick={add}>
            {pending ? w.add.adding : w.add.button}
          </button>
        </div>
        <p className="gm-hint"><Ltr text={w.add.hint} /></p>
        <p className="gm-hint"><Ltr text={w.add.invite} /></p>
      </div>

      {note && (
        <p className={note.ok ? "gm-hint" : "gm-err"} role="status">
          {note.text}
          {note.link && (
            <>
              {" "}
              <a href={note.link} target="_blank" rel="noopener noreferrer">{w.test.openPost}</a>
            </>
          )}
        </p>
      )}
    </div>
  );
}
