"use client";

import Link from "next/link";
import { signIn } from "next-auth/react";

import { useLang } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { safeNext } from "@/lib/safe-next";

/**
 * The sign-in step of the consent page, for a visitor with no session. Google (when configured) is the primary way, with
 * the callback set to this very authorize request; email goes to the shop sign-in or sign-up with the same address as ?next.
 * Nothing here takes an address from the user: callbackUrl is computed by the server and checked again against safeNext.
 */
export function SignInStep({
  clientName, callbackUrl, loginHref, signupHref, googleEnabled,
}: {
  clientName: string;
  /** The authorize request as a same-site path; null when it did not pass the same-site check. */
  callbackUrl: string | null;
  loginHref: string;
  signupHref: string;
  googleEnabled: boolean;
}) {
  const w = mcpWords(useLang()).consent;
  const safe = callbackUrl && safeNext(callbackUrl, "") === callbackUrl ? callbackUrl : null;
  const withGoogle = googleEnabled && !!safe;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <h1 className="gm-title kufi" style={{ margin: 0 }}>{w.signInTitle(clientName)}</h1>
      <p className="gm-hint" style={{ margin: 0 }}>{w.signInHint}</p>
      {withGoogle && (
        <button type="button" className="gm-btn block" onClick={() => signIn("google", { callbackUrl: safe })}>
          <span className="gm-g" aria-hidden="true">G</span> {w.google}
        </button>
      )}
      <Link href={loginHref} className={`gm-btn block${withGoogle ? " quiet" : ""}`} style={{ textAlign: "center" }}>
        {w.useEmail}
      </Link>
      <p style={{ margin: 0, textAlign: "center" }}>
        <Link href={signupHref} className="gm-link" style={{ fontSize: 13 }}>{w.createAccount}</Link>
      </p>
    </div>
  );
}
