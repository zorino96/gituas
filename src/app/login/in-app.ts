"use client";

import { useEffect, useState } from "react";

/** The Facebook, Instagram, TikTok and other apps' built-in browsers: Google refuses sign-in there (403 disallowed_useragent). */
export const IN_APP_UA = /FBAN|FBAV|FB_IAB|FBIOS|Instagram|TikTok|musical_ly|Bytedance|Snapchat|Line\/|; wv\)/i;

export function isInAppBrowser(ua: string): boolean {
  return IN_APP_UA.test(ua);
}

/** True after mount when the page is open inside an app's built-in browser. */
export function useInAppBrowser(): boolean {
  const [inApp, setInApp] = useState(false);
  useEffect(() => {
    setInApp(typeof navigator !== "undefined" && isInAppBrowser(navigator.userAgent || ""));
  }, []);
  return inApp;
}
