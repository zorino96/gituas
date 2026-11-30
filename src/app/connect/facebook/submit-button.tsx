"use client";

import { useFormStatus } from "react-dom";

/**
 * The chooser's submit button, locked while the connect runs. Facebook can take a few seconds;
 * a second press would arrive after the first already used up the choice and land on "time ran out".
 */
export function ConnectButton({ label, busyLabel }: { label: string; busyLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="gm-btn block" disabled={pending} aria-busy={pending}>
      {pending ? busyLabel : label}
    </button>
  );
}
