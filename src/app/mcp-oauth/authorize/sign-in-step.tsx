"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { signIn } from "next-auth/react";

import { useLang } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import type { McpScope } from "@/lib/mcp/tokens";
import { safeNext } from "@/lib/safe-next";
import { useInAppBrowser } from "@/app/login/in-app";
import { OpenInBrowser } from "@/app/login/open-in-browser";
import { beginConsentAction } from "./actions";

/**
 * The sign-in step of the consent page, for a visitor with no session. It names the app, where they return to and what it
 * can do, and the two buttons are the person's own click: pressing either signs them in and allows this one request (with
 * nothing connected yet, the page shows the connect buttons first and the grant waits for a connect or for Allow). The
 * server action re-checks the request, leaves a signed single-use ten-minute cookie that names exactly it, and only then
 * sign-in starts (Google comes back to this very authorize request; email goes to the shop sign-in with it as ?next).
 * Nothing here takes an address from the user: the return path is computed by the server and checked again against safeNext.
 */
export function SignInStep({
  fields, clientName, host, scopes, callbackUrl, signupHref, googleEnabled,
}: {
  /** The authorize request exactly as sent (client_id, redirect_uri, code_challenge, scope, state, resource when sent). */
  fields: Record<string, string>;
  clientName: string;
  /** Where the person returns to after the app is allowed. */
  host: string;
  scopes: McpScope[];
  /** The authorize request as a same-site path; null when it did not pass the same-site check. */
  callbackUrl: string | null;
  signupHref: string;
  googleEnabled: boolean;
}) {
  const words = mcpWords(useLang());
  const w = words.consent;
  const sc = words.scopes;
  const safe = callbackUrl && safeNext(callbackUrl, "") === callbackUrl ? callbackUrl : null;
  // Google refuses to sign anyone in inside another app's browser: there the person is offered the real one instead.
  const inApp = useInAppBrowser();
  const withGoogle = googleEnabled && !!safe && !inApp;
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);

  function go(method: "google" | "email") {
    setFailed(false);
    start(async () => {
      const r = await beginConsentAction(fields, method);
      if (!r.ok || safeNext(r.next, "") !== r.next) {
        setFailed(true);
        return;
      }
      if (method === "google") await signIn("google", { callbackUrl: r.next });
      else window.location.assign(r.next);
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, overflowWrap: "anywhere" }}>
      <h1 className="gm-title kufi" style={{ margin: 0 }}>{w.signInTitle(clientName)}</h1>
      <p className="gm-hint" style={{ margin: 0 }}>{w.afterAllow(host)}</p>
      <div>
        <p className="gm-sec" style={{ marginTop: 0 }}>{w.scopesTitle}</p>
        <ul style={{ margin: 0, paddingInlineStart: 18, display: "flex", flexDirection: "column", gap: 4 }}>
          {scopes.map((s) => (
            <li key={s}>
              <strong>{sc[s].title}</strong>
            </li>
          ))}
        </ul>
      </div>
      <p className="gm-hint" style={{ margin: 0 }}>{w.signInHint(clientName)}</p>
      {failed && <p className="gm-err">{w.badRequest}</p>}
      {googleEnabled && !!safe && inApp && <OpenInBrowser />}
      {withGoogle && (
        <button type="button" className="gm-btn block" disabled={pending} onClick={() => go("google")}>
          <span className="gm-g" aria-hidden="true">G</span> {w.googleAllow(clientName)}
        </button>
      )}
      <button type="button" className={`gm-btn block${withGoogle ? " quiet" : ""}`} disabled={pending} onClick={() => go("email")}>
        {w.emailAllow}
      </button>
      <p style={{ margin: 0, textAlign: "center" }}>
        <Link href={signupHref} className="gm-link" style={{ fontSize: 13 }}>{w.createAccount}</Link>
      </p>
    </div>
  );
}
