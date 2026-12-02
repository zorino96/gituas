// Gituas service worker: Web Push and an offline page for failed navigations. It caches ONLY /offline.
// It never caches /api, signed-in pages or any other response.

const CACHE = "gituas-shell-v1";
const OFFLINE = "/offline";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.add(new Request(OFFLINE, { credentials: "omit" })))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Only a page navigation inside /app that fails (no connection) gets the offline page. Everything else goes straight to the network.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.mode !== "navigate" || req.method !== "GET") return;
  if (!new URL(req.url).pathname.startsWith("/app")) return;
  event.respondWith(
    fetch(req).catch(() => caches.open(CACHE).then((c) => c.match(OFFLINE)).then((r) => r || Response.error())),
  );
});

// The server sends {title, body, url, tag} and, for ONE waiting low-risk card, decide: {runId, confirm, cancel, labels}. The two
// tokens are bound to that run, its person and workspace; they are only ever posted to /api/push/decide. Never message content.
const str = (v) => (typeof v === "string" ? v : "");
const appPath = (v) => (typeof v === "string" && v.startsWith("/app") ? v : "/app/assistant");

function decideOf(d) {
  const x = d && d.decide;
  const l = x && x.labels;
  if (!x || !l || !str(x.runId) || !str(x.confirm) || !str(x.cancel) || !str(l.confirm) || !str(l.cancel)) return null;
  return {
    runId: x.runId,
    confirm: x.confirm,
    cancel: x.cancel,
    labels: { confirm: l.confirm, cancel: l.cancel, approved: str(l.approved), declined: str(l.declined), failed: str(l.failed) },
  };
}

self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = {};
  }
  const title = str(d.title) || "Gituas";
  const decide = decideOf(d);
  const opts = {
    body: str(d.body),
    tag: str(d.tag) || undefined,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    data: { url: appPath(d.url), decide },
  };
  if (decide) {
    opts.actions = [
      { action: "confirm", title: decide.labels.confirm },
      { action: "cancel", title: decide.labels.cancel },
    ];
  }
  event.waitUntil(self.registration.showNotification(title, opts));
});

function openApp(path) {
  const target = new URL(path, self.location.origin).href;
  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      if (c.url.startsWith(self.location.origin + "/app") && "focus" in c) {
        return c.focus().then((w) => (w && "navigate" in w ? w.navigate(target) : w));
      }
    }
    return self.clients.openWindow(target);
  });
}

// Approve / Decline pressed on the notification: post the run's own token (no cookie, JSON only), then replace the notification
// with the result. The server runs every check; a replay or an old card only reports where the card ended.
function decideFromNotification(n, decide, action) {
  const url = appPath(n.data && n.data.url);
  const say = (body) =>
    self.registration.showNotification(n.title || "Gituas", {
      body,
      tag: n.tag || undefined,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url, decide: null },
    });
  return fetch("/api/push/decide", {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId: decide.runId, action, token: action === "confirm" ? decide.confirm : decide.cancel }),
  })
    .then((r) => r.json().catch(() => null))
    .then((j) => {
      const status = j && j.ok ? j.status : "";
      if (status === "DONE") return say(decide.labels.approved || decide.labels.confirm);
      if (status === "CANCELLED") return say(decide.labels.declined || decide.labels.cancel);
      return say(decide.labels.failed || "");
    })
    .catch(() => say(decide.labels.failed || ""));
}

self.addEventListener("notificationclick", (event) => {
  const n = event.notification;
  n.close();
  const data = n.data || {};
  const decide = decideOf({ decide: data.decide });
  if ((event.action === "confirm" || event.action === "cancel") && decide) {
    event.waitUntil(decideFromNotification(n, decide, event.action));
    return;
  }
  event.waitUntil(openApp(appPath(data.url)));
});
