"use client";

import { useEffect, useRef, useState } from "react";

import { useLang } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { autoConsentAction } from "./actions";

/**
 * The second half of one click: the person pressed "Continue ... and allow <app>" a moment ago (a signed cookie names this exact
 * request) and is now signed in with one workspace. The grant is finished here, by the same action path as the Allow button,
 * then the browser goes to the app's own address (it may be an app scheme, so not a server redirect). If anything is off the
 * person is offered the normal Allow page instead.
 */
export function AutoConsent({ fields, clientName, host }: { fields: Record<string, string>; clientName: string; host: string }) {
  const w = mcpWords(useLang()).consent;
  const ran = useRef(false);
  const [state, setState] = useState<{ kind: "working" } | { kind: "done"; url: string } | { kind: "failed" }>({ kind: "working" });

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    autoConsentAction(fields)
      .then((r) => {
        if (!r.ok) {
          setState({ kind: "failed" });
          return;
        }
        setState({ kind: "done", url: r.url });
        window.location.assign(r.url);
      })
      .catch(() => setState({ kind: "failed" }));
  }, [fields]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <h1 className="gm-title kufi" style={{ margin: 0 }}>{w.autoTitle(clientName)}</h1>
      <p className="gm-hint" style={{ margin: 0 }} role="status">{w.autoReturn(host)}</p>
      {state.kind === "done" && (
        <a className="gm-link" href={state.url}>{w.autoOpen(host)}</a>
      )}
      {state.kind === "failed" && (
        <>
          <p className="gm-err">{w.autoFailed}</p>
          <button type="button" className="gm-btn block" onClick={() => window.location.reload()}>{w.autoReview}</button>
        </>
      )}
    </div>
  );
}
