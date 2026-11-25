// Network first, falling back to the cache, so the app works offline
// but always picks up new content when online. The API is never cached.
// It works wherever the app is served: at its own address (scope "/") or inside Home (scope "/spanish/"), so API
// paths come from the scope. Home's apps share one origin and so one cache storage: only "lp-" caches are this app's.
const CACHE = "lp-v8";
const BASE = new URL(self.registration.scope).pathname; // "/" or "/spanish/"
const SHELL = ["./", "index.html", "kit.css", "styles.css", "manifest.webmanifest", "icon.svg",
  "js/app.js", "js/srs.js", "js/speech.js", "js/cloze.js", "js/compare.js", "js/merge.js", "js/recorder.js", "js/sync.js", "js/extras.js", "js/forms.js", "js/route.js",
  "data/languages.json", "data/es-MX/core.json", "data/es-MX/essentials.json", "data/es-MX/getting-around.json",
  "data/es-MX/food-lodging.json", "data/es-MX/shopping-money.json", "data/es-MX/health-emergencies.json",
  "data/es-MX/small-talk.json", "data/es-MX/florida.json",
  "data/es-MX/listening.json", "data/es-MX/scenarios.json", "data/es-MX/grammar.json"];

self.addEventListener("install", (e) => {
  // Cache what we can; a sign-in redirect must not stop the install.
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("lp-") && k !== CACHE && k !== AUDIO).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const AUDIO = "lp-audio-v1";

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Natural-voice audio never changes for a given phrase: keep it for offline use.
  if (e.request.method === "GET" && url.origin === location.origin && url.pathname === BASE + "api/tts") {
    e.respondWith(
      caches.open(AUDIO).then(async (c) => {
        const hit = await c.match(e.request);
        if (hit) return hit;
        const res = await fetch(e.request);
        if (res.ok && (res.headers.get("content-type") || "").startsWith("audio/")) c.put(e.request, res.clone());
        return res;
      }),
    );
    return;
  }
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith(BASE + "api/") || url.pathname.startsWith("/cdn-cgi/")) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.open(CACHE).then((c) => c.match(e.request).then((r) => r || c.match("index.html")))), // only our own cache: the origin may be shared
  );
});
