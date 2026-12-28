import type { MetadataRoute } from "next";

// Installable web app (served at /manifest.webmanifest without sign-in). Only the shell is installable; no API or user page is cached.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Gituas",
    short_name: "Gituas",
    description: "Your social accounts in Claude, with automatic replies, orders and video ads.",
    start_url: "/app/assistant",
    scope: "/app",
    id: "/app/assistant",
    display: "standalone",
    orientation: "portrait",
    lang: "ckb",
    dir: "rtl",
    background_color: "#fafafa",
    theme_color: "#070a14",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
