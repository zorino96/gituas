"use client";

import { useState, useTransition } from "react";
import { signOut } from "next-auth/react";

import { useLang } from "@/lib/i18n/client";
import { teamWords } from "@/lib/i18n/team-words";
import { joinReasonKey, signInHrefFor } from "@/lib/workspace/team-ui";
import { acceptInviteAction } from "./actions";

/** The accept button. On success the server action redirects into the workspace; a refusal comes back as a code and is worded here. */
export function AcceptForm({ token, email }: { token: string; email: string }) {
  const w = teamWords(useLang()).join;
  const [problem, setProblem] = useState<keyof typeof w.problems | null>(null);
  const [pending, start] = useTransition();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <p className="gm-hint" style={{ margin: 0 }}>
        {w.signedAs} <bdi className="gm-ltr" dir="ltr">{email}</bdi>
      </p>
      <button
        type="button"
        className="gm-btn"
        disabled={pending}
        onClick={() => {
          setProblem(null);
          start(async () => {
            const r = await acceptInviteAction(token);
            // Only a refusal returns: success redirects away.
            if (r && !r.ok) setProblem(joinReasonKey(r.reason));
          });
        }}
      >
        {pending ? w.accepting : w.accept}
      </button>
      {problem && (
        <p className="gm-err" role="alert" style={{ margin: 0 }}>
          {w.problems[problem]}
        </p>
      )}
      <button type="button" className="gm-btn quiet small" disabled={pending} onClick={() => signOut({ callbackUrl: signInHrefFor(token) })}>
        {w.otherAccount}
      </button>
    </div>
  );
}
