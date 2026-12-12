"use client";

// Tap to record, tap to stop (or 60 s), the text comes back for the box. The microphone is asked for only after the tap.

import { useCallback, useEffect, useRef, useState } from "react";

export const MAX_SECONDS = 60;
export type VoiceState = "idle" | "recording" | "sending";
export type VoiceError = "denied" | "unsupported" | "empty" | "tooBig" | "limit" | "plan" | "failed";

const TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];

export function voiceSupported(): boolean {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
}

export function errorOfCode(code: string | undefined): VoiceError {
  if (code === "empty") return "empty";
  if (code === "size" || code === "length") return "tooBig";
  if (code === "limit" || code === "allowance") return "limit";
  if (code === "plan") return "plan";
  return "failed";
}

export function useVoiceInput(onText: (text: string) => void) {
  const [state, setState] = useState<VoiceState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<VoiceError | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const started = useRef(0);
  const cancelled = useRef(false);

  const release = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);

  useEffect(
    () => () => {
      cancelled.current = true;
      if (rec.current?.state === "recording") rec.current.stop();
      release();
    },
    [release],
  );

  const stop = useCallback(() => {
    if (rec.current?.state === "recording") rec.current.stop();
  }, []);

  const start = useCallback(async () => {
    setError(null);
    if (!voiceSupported()) return setError("unsupported");
    let s: MediaStream;
    try {
      s = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return setError("denied");
    }
    stream.current = s;
    cancelled.current = false;
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const r = new MediaRecorder(s, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    r.onstop = async () => {
      const secs = Math.round((Date.now() - started.current) / 1000);
      release();
      if (cancelled.current) return;
      const blob = new Blob(chunks, { type: (r.mimeType || type || "audio/webm").split(";")[0] });
      if (blob.size === 0) {
        setState("idle");
        return setError("empty");
      }
      setState("sending");
      try {
        const res = await fetch("/api/chat/transcribe", { method: "POST", headers: { "Content-Type": blob.type, "X-Audio-Seconds": String(secs) }, body: blob });
        const j = (await res.json().catch(() => null)) as { ok?: boolean; text?: string; code?: string } | null;
        if (j?.ok && j.text) onText(j.text);
        else setError(errorOfCode(j?.code));
      } catch {
        setError("failed");
      }
      setState("idle");
    };
    rec.current = r;
    started.current = Date.now();
    setSeconds(0);
    r.start();
    setState("recording");
    timer.current = setInterval(() => {
      const n = Math.floor((Date.now() - started.current) / 1000);
      setSeconds(n);
      if (n >= MAX_SECONDS) stop();
    }, 250);
  }, [onText, release, stop]);

  return { state, seconds, error, start, stop, clearError: () => setError(null) };
}
