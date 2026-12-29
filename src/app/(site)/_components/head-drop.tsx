"use client";

import { usePathname } from "next/navigation";

/**
 * A small control of the header that opens a panel of links. It is a plain <details>: it opens with a tap or the
 * keyboard and its links are in the page without any script. The script only closes it again: the header stays on
 * screen between pages, so a new page gets a new (closed) one, and a tap on a link to the same page closes it too.
 */
export function HeadDrop({ className, label, summary, children }: { className: string; label: string; summary: React.ReactNode; children: React.ReactNode }) {
  return (
    <details
      key={usePathname()}
      name="site-head"
      className={`site-drop ${className}`}
      onClick={(e) => {
        if ((e.target as Element).closest("a")) e.currentTarget.open = false;
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.currentTarget.open = false;
        e.currentTarget.querySelector("summary")?.focus();
      }}
    >
      <summary aria-label={label}>{summary}</summary>
      <div className="site-drop-panel">{children}</div>
    </details>
  );
}
