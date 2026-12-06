"use client";

import { useSyncExternalStore } from "react";

import { isLang, LANG_COOKIE, type Lang } from "./lang";

function readCookie(): Lang {
  const m = document.cookie.split("; ").find((c) => c.startsWith(`${LANG_COOKIE}=`));
  const v = m?.slice(LANG_COOKIE.length + 1);
  return isLang(v) ? v : "en";
}

const subscribe = () => () => {};

/** The saved language read in the browser, for screens that render outside every provider (error pages). English on the server and when nothing is saved. */
export function useCookieLang(): Lang {
  return useSyncExternalStore(subscribe, readCookie, () => "en");
}
