"use client";

// The workspace switcher: shown only to a person who belongs to more than one workspace (a shop of their own and the one they were
// invited to). It sets the cookie through a server action and reloads the screen; the server re-checks membership on every request.

import { useState, useTransition } from "react";

import { useLang } from "@/lib/i18n/client";
import { teamWords } from "@/lib/i18n/team-words";
import { roleKey } from "@/lib/workspace/team-ui";
import { showSwitcher, type SwitchChoice } from "@/lib/workspace/switcher";
import { switchWorkspaceAction } from "./workspace-actions";

export function WorkspaceSwitcher({ choices, currentId }: { choices: SwitchChoice[]; currentId: string }) {
  const w = teamWords(useLang());
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  if (!showSwitcher(choices)) return null;

  const label = (c: SwitchChoice) => `${c.name} (${w.roles[roleKey(c.role)]})`;

  return (
    <div style={{ padding: "0 12px 10px" }}>
      <label className="gm-hint" htmlFor="gm-ws-switch" style={{ display: "block", margin: "0 0 4px" }}>
        {pending ? w.switcher.switching : w.switcher.label}
      </label>
      <select
        id="gm-ws-switch"
        className="gm-input"
        style={{ minHeight: 40 }}
        value={currentId}
        disabled={pending}
        onChange={(e) => {
          const id = e.target.value;
          if (id === currentId) return;
          setFailed(false);
          start(async () => {
            const r = await switchWorkspaceAction(id);
            if (!r.ok) return setFailed(true);
            // Chat threads, the plan and every page belong to the workspace: start from the app's front door in the new one.
            window.location.assign("/app");
          });
        }}
      >
        {choices.map((c) => (
          <option key={c.id} value={c.id}>
            {label(c)}
          </option>
        ))}
      </select>
      {failed && (
        <p className="gm-err" role="alert" style={{ margin: "4px 0 0" }}>
          {w.switcher.failed}
        </p>
      )}
    </div>
  );
}
