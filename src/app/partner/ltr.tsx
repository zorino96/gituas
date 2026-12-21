import type { ReactNode } from "react";

/** Latin bits inside Kurdish or Arabic text (a link, an e-mail address, a date, a code) read left to right and keep their place in the line. */
export function Ltr({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <bdi dir="ltr" className={`pt-ltr${className ? ` ${className}` : ""}`}>
      {children}
    </bdi>
  );
}
