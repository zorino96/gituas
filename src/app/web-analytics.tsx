"use client";

import { useEffect } from "react";

// Cloudflare Web Analytics for gituas.com: cookieless page-view and visit counts with the visitor's country, no individual tracking.
// gituas.com is DNS-only at Cloudflare (no proxy), so the beacon cannot be injected for us: it is loaded here, by hand.
// Only on the shop's own host: not on hawalnoos.com, not on localhost or a preview host. The token is public (it is in the page).
const TOKEN = "53f708a7bd4c437f803d36459601795a";
const HOSTS = new Set(["gituas.com", "www.gituas.com"]);

export function WebAnalytics() {
  useEffect(() => {
    if (!HOSTS.has(window.location.hostname)) return;
    if (document.querySelector("script[data-cf-beacon]")) return;
    const s = document.createElement("script");
    s.defer = true;
    s.src = "https://static.cloudflareinsights.com/beacon.min.js";
    s.setAttribute("data-cf-beacon", JSON.stringify({ token: TOKEN }));
    document.body.appendChild(s);
  }, []);
  return null;
}
