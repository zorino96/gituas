"use client";

// "Notify me": registers the service worker (only here, after sign-in) and subscribes this browser to Web Push. The permission is
// asked for only inside `toggle`, which a tap calls. With push off on the server (no VAPID keys) the state stays "hidden".

import { useCallback, useEffect, useRef, useState } from "react";

import { iosNeedsInstall, urlBase64ToBytes } from "@/lib/push/client";

export type PushState = "hidden" | "ios" | "off" | "on" | "denied" | "busy";
export type PushError = "failed" | null;

const post = (url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.ok);

export function usePush() {
  const [state, setState] = useState<PushState>("hidden");
  const [error, setError] = useState<PushError>(null);
  const key = useRef("");

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const info = (await fetch("/api/push/subscribe", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))) as { enabled?: boolean; publicKey?: string } | null;
        if (!live || !info?.enabled || !info.publicKey) return;
        key.current = info.publicKey;
        const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
        if (iosNeedsInstall(navigator.userAgent, navigator.maxTouchPoints, standalone)) return setState("ios");
        if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return;
        const reg = await navigator.serviceWorker.register("/sw.js");
        const sub = await reg.pushManager.getSubscription();
        if (!live) return;
        setState(Notification.permission === "denied" ? "denied" : sub && Notification.permission === "granted" ? "on" : "off");
      } catch {
        // push stays hidden
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const toggle = useCallback(async () => {
    if (state !== "off" && state !== "on" && state !== "denied") return;
    const was = state;
    setError(null);
    setState("busy");
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (was === "on") {
        if (sub) {
          await post("/api/push/unsubscribe", { endpoint: sub.endpoint });
          await sub.unsubscribe();
        }
        return setState("off");
      }
      // The permission prompt appears here, from the tap.
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return setState(perm === "denied" ? "denied" : "off");
      const made = sub ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(key.current) }));
      const json = made.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      const saved = json.endpoint && json.keys?.p256dh && json.keys.auth ? await post("/api/push/subscribe", { endpoint: json.endpoint, keys: json.keys }) : false;
      if (!saved) {
        await made.unsubscribe().catch(() => undefined);
        setError("failed");
        return setState("off");
      }
      setState("on");
    } catch {
      setError("failed");
      setState(was === "on" ? "on" : "off");
    }
  }, [state]);

  return { state, error, toggle };
}
