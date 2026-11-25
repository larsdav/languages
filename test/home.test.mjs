// The app inside Home (larsdav/home) at /spanish/: every address its pages use is relative (a path starting with "/"
// would leave /spanish/), and the service worker keeps to its own scope and its own caches (Home's apps share one
// origin, and so one cache storage).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";

const read = (f) => readFileSync(new URL("../public/" + f, import.meta.url), "utf8");

test("the page and its scripts use only relative addresses", () => {
  const refs = [...read("index.html").matchAll(/\b(?:href|src|action)\s*=\s*["']([^"']*)["']/gi)].map((m) => m[1]);
  for (const r of refs) assert.ok(!r.startsWith("/"), `root-relative address in index.html: ${r}`);
  for (const f of readdirSync(new URL("../public/js/", import.meta.url))) {
    const js = read("js/" + f);
    const rooted = [...js.matchAll(/["'`](\/(?:[^"'`/<>\s][^"'`<>\s]*)?)["'`]/g)]
      .filter((m) => !/\.(split|join|replace|startsWith|endsWith|includes)\($/.test(js.slice(Math.max(0, m.index - 12), m.index))) // text, not an address
      .map((m) => m[1]).filter((u) => !u.startsWith("/cdn-cgi/access/"));
    assert.deepEqual(rooted, [], `root-relative address in js/${f}`);
  }
  const m = JSON.parse(read("manifest.webmanifest"));
  assert.equal(m.id, undefined); // identity follows start_url, which differs between the app's address and Home
  assert.equal(m.start_url, "./");
});

// runs public/sw.js with a made-up scope, cache storage and network
async function runSw(scope, existing) {
  const handlers = {}, store = new Map(existing.map((k) => [k, new Map()]));
  const caches = {
    keys: async () => [...store.keys()], delete: async (k) => store.delete(k),
    open: async (k) => { if (!store.has(k)) store.set(k, new Map()); const c = store.get(k);
      return { add: async (u) => c.set(new URL(u, scope).pathname, 1), put: async (r) => c.set(new URL(r.url).pathname, 1), match: async () => undefined }; },
    match: async () => undefined,
  };
  const self = { registration: { scope }, addEventListener: (t, f) => (handlers[t] = f), skipWaiting: async () => {}, clients: { claim: async () => {} } };
  const fetched = [];
  const fetch = async (r) => { fetched.push(new URL(r.url).pathname); return new Response("x", { headers: { "content-type": "audio/mpeg" } }); };
  vm.runInNewContext(read("sw.js"), { self, caches, URL, location: new URL(scope), fetch, Promise, Response });
  const wait = [], ev = { waitUntil: (p) => wait.push(p) };
  handlers.install(ev); handlers.activate(ev); await Promise.all(wait);
  // what the fetch handler does with a request: "network" (left alone) or "handled"
  const onFetch = (path, method = "GET") => { let handled = false; handlers.fetch({ request: new Request(new URL(path, scope), { method }), respondWith: () => (handled = true) }); return handled ? "handled" : "network"; };
  return { store, onFetch };
}

test("inside Home the service worker clears only its own old caches", async () => {
  const { store } = await runSw("https://home.example/spanish/", ["notes-static-1", "run-static-2", "meals-shell", "lp-v6", "lp-audio-v1"]);
  for (const k of ["notes-static-1", "run-static-2", "meals-shell", "lp-audio-v1"]) assert.ok(store.has(k), k);
  assert.ok(!store.has("lp-v6"), "its own old cache is cleared");
  assert.ok([...store.get("lp-v8").keys()].every((u) => u.startsWith("/spanish/")));
});

test("inside Home the API is never cached and spoken audio is, under /spanish/", async () => {
  const { onFetch } = await runSw("https://home.example/spanish/", []);
  assert.equal(onFetch("/spanish/api/sync", "GET"), "network");
  assert.equal(onFetch("/spanish/api/tts?voice=a&text=hola"), "handled"); // the audio cache
  assert.equal(onFetch("/spanish/js/app.js"), "handled"); // network first, cache fallback
  assert.equal(onFetch("/cdn-cgi/access/logout"), "network");
});

test("at its own address the service worker behaves as before", async () => {
  const { store, onFetch } = await runSw("https://languages.example/", ["lp-v6"]);
  assert.ok(!store.has("lp-v6"));
  assert.ok(store.get("lp-v8").has("/") && store.get("lp-v8").has("/js/app.js"));
  assert.equal(onFetch("/api/sync"), "network");
  assert.equal(onFetch("/api/tts?voice=a&text=hola"), "handled");
});

test("the offline shell holds every stylesheet and script the page loads, so an installed app opens offline looking right", async () => {
  const loaded = [...read("index.html").matchAll(/<(?:link[^>]*rel="stylesheet"[^>]*href|script[^>]*src)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(loaded.includes("kit.css") && loaded.includes("styles.css"), loaded.join(", "));
  const { store } = await runSw("https://languages.example/", []);
  for (const f of loaded) assert.ok(store.get("lp-v8").has("/" + f), `${f} is in the service worker's shell`);
});

test("a warning note keeps the warning colour (.note sets text colour, so .note.warn must set it again)", () => {
  assert.match(read("styles.css"), /\.note\.warn \{[^}]*color: var\(--warn-text\)/);
});
