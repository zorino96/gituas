"use client";

import { useEffect, useRef, useState } from "react";

import { useLang, useT } from "@/lib/i18n/client";
import { chromeIntentUrl, platformOf, safariUrl, withCampaign, withLang } from "./open-in-browser-url";

/** Shown only inside an app's built-in browser (Instagram, Facebook, TikTok): one tap to the real browser, plus copy link. The other browser has none of our cookies, so the campaign the person came from and the page's language go along in the address. */
export function OpenInBrowser({ campaign = "" }: { campaign?: string }) {
  const t = useT();
  const c = t.auth.common;
  const lang = useLang();
  const carried = (search: string) => withLang(withCampaign(search, campaign), lang);
  const [platform, setPlatform] = useState<"android" | "ios" | "other">("other");
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setPlatform(platformOf(navigator.userAgent || ""));
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, []);

  function open() {
    const { host, pathname, search } = window.location;
    const loc = { host, pathname, search: carried(search) };
    if (platform === "android") {
      window.location.href = chromeIntentUrl(loc);
    } else if (platform === "ios") {
      window.location.href = safariUrl(loc);
      timer.current = setTimeout(() => { if (document.visibilityState === "visible") setManual(true); }, 1500);
    } else {
      setManual(true);
    }
  }

  async function copy() {
    const { origin, pathname, search, hash } = window.location;
    const url = `${origin}${pathname}${carried(search)}${hash}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = url;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch { /* the manual steps stay visible */ }
      document.body.removeChild(ta);
    }
    setCopied(true);
    setManual(true);
  }

  return (
    <div role="note" style={{ marginBottom: 12 }}>
      <button type="button" className="gm-btn block" onClick={open}>
        {platform === "ios" ? c.openInSafari : c.openInChrome}
      </button>
      <button type="button" className="gm-btn block" style={{ marginTop: 8 }} onClick={copy}>
        {copied ? c.linkCopied : c.copyLink}
      </button>
      <p className="gm-sub" style={{ marginTop: 8, marginBottom: 0 }}>{c.inAppGoogle}</p>
      {manual && <p className="gm-sub" style={{ marginTop: 6, marginBottom: 0 }}>{c.inAppManual}</p>}
      <div className="gm-or">{c.orEmail}</div>
    </div>
  );
}
