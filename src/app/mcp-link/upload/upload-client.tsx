"use client";

import { useRef, useState } from "react";

import { useLang } from "@/lib/i18n/client";
import { mcpWords } from "@/lib/i18n/mcp-words";
import { uploadRefusal } from "@/lib/upload-words";

type Phase = { s: "idle" } | { s: "busy"; pct: number } | { s: "done"; id: string } | { s: "failed"; why?: string };

async function post(body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  try {
    const r = await fetch("/api/mcp/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = (await r.json()) as Record<string, unknown>;
    return j;
  } catch {
    return null;
  }
}

/** PUT with progress straight to storage (fetch has no upload progress). */
function put(url: string, file: File, onPct: (n: number) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    x.setRequestHeader("content-type", file.type);
    x.upload.onprogress = (e) => e.lengthComputable && onPct(Math.round((e.loaded / e.total) * 100));
    x.onload = () => resolve(x.status >= 200 && x.status < 300);
    x.onerror = () => resolve(false);
    x.send(file);
  });
}

export function UploadClient({ token, kind }: { token: string; kind: "image" | "video" }) {
  const lang = useLang();
  const words = mcpWords(lang);
  const w = words.link;
  const input = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>({ s: "idle" });
  const [copied, setCopied] = useState(false);

  async function send(file: File) {
    setPhase({ s: "busy", pct: 0 });
    const p = await post({ t: token, step: "presign", contentType: file.type, size: file.size });
    if (!p || typeof p.uploadUrl !== "string") {
      // A full day or month is said in words: trying again would not help.
      const full = p && typeof p.error === "string" ? uploadRefusal(p.error, lang) : "";
      return setPhase({ s: "failed", ...(full && full !== p?.error ? { why: full } : {}) });
    }
    if (!(await put(p.uploadUrl, file, (pct) => setPhase({ s: "busy", pct })))) return setPhase({ s: "failed" });
    const c = await post({ t: token, step: "complete" });
    if (!c || typeof c.mediaId !== "string") return setPhase({ s: "failed" });
    // The link is used up: take its token out of the address bar.
    try {
      window.history.replaceState(null, "", window.location.pathname);
    } catch {
      /* not needed */
    }
    setPhase({ s: "done", id: c.mediaId });
  }

  async function copy(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
    } catch {
      /* the id is shown to copy by hand */
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <h1 className="gm-title kufi" style={{ margin: 0 }}>{kind === "video" ? w.uploadVideo : w.uploadImage}</h1>
      {phase.s === "done" ? (
        <>
          <p style={{ margin: 0 }}>{words.back.uploaded}</p>
          <p dir="ltr" style={{ margin: 0, wordBreak: "break-all", fontWeight: 600 }}>{words.back.mediaId(phase.id)}</p>
          <button type="button" className="gm-btn quiet block" onClick={() => copy(phase.id)}>{copied ? w.copied : w.copy}</button>
        </>
      ) : (
        <>
          <input
            ref={input}
            type="file"
            hidden
            accept={kind === "video" ? "video/mp4,video/quicktime" : "image/jpeg,image/png,image/webp"}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void send(f);
            }}
          />
          <button
            type="button"
            className="gm-btn block"
            style={{ minHeight: 72, fontSize: 18 }}
            disabled={phase.s === "busy"}
            onClick={() => input.current?.click()}
          >
            {phase.s === "busy" ? w.uploading(phase.pct) : phase.s === "failed" ? w.again : kind === "video" ? w.pickVideo : w.pickImage}
          </button>
          {phase.s === "busy" ? (
            <progress value={phase.pct} max={100} style={{ width: "100%" }} aria-label={w.uploading(phase.pct)} />
          ) : null}
          {phase.s === "failed" ? <p className="gm-err">{phase.why ?? w.uploadFailed}</p> : null}
        </>
      )}
    </div>
  );
}
