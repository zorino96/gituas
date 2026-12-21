// The QR code of a partner link, made on the server as one SVG path (same method as the Telegram owner link: src/lib/telegram/owner-link.ts).
import qrcode from "qrcode-generator";

const EDGE = 4;

export interface QrPath {
  path: string;
  size: number;
}

/** The dark squares of the QR code of `text` as a path in a `size` x `size` box (with a 4-square quiet edge). Empty when it cannot be made. */
export function qrPath(text: string): QrPath {
  try {
    const code = qrcode(0, "M");
    code.addData(text);
    code.make();
    const n = code.getModuleCount();
    let path = "";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (code.isDark(y, x)) path += `M${x + EDGE} ${y + EDGE}h1v1h-1z`;
    return { path, size: n + EDGE * 2 };
  } catch {
    return { path: "", size: 0 };
  }
}
