// Network first, falling back to the cache, so the app works offline
// but always picks up new content when online.
const CACHE = "lp-v1";
const SHELL = ["./", "index.html", "styles.css", "js/app.js", "js/srs.js", "js/speech.js", "manifest.webmanifest", "icon.svg",
  "data/languages.json", "data/es-MX/core.json", "data/es-MX/essentials.json", "data/es-MX/getting-around.json"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("index.html"))),
  );
});
