"use client";

// "@BotFather" and "/newbot" inside Kurdish or Arabic text: isolate the Latin bits, or the browser
// moves the @ and / to the wrong end ("BotFather@").
export function Ltr({ text }: { text: string }) {
  return text.split(/([@/]?[A-Za-z][\w.]*)/).map((part, i) => (i % 2 ? <bdi key={i} dir="ltr">{part}</bdi> : part));
}
