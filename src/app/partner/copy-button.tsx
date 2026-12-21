"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";

/** Copies `text` to the clipboard. The words come from the server so this file holds no language. */
export function CopyButton({ text, label, doneLabel, failLabel }: { text: string; label: string; doneLabel: string; failLabel: string }) {
  const [state, setState] = useState<"idle" | "done" | "fail">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("done");
    } catch {
      setState("fail");
    }
    setTimeout(() => setState("idle"), 2000);
  }

  return (
    <button type="button" className="gm-btn quiet small" onClick={copy} aria-live="polite">
      {state === "done" ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      {state === "done" ? doneLabel : state === "fail" ? failLabel : label}
    </button>
  );
}
