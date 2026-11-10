// The sync server's storage rules (src/store.js), against a stand-in for Durable Object storage that refuses
// any one value over 2 MB, as the real one does.
import test from "node:test";
import assert from "node:assert/strict";
import { cleanProgress, loadProgress, saveProgress, mergeInto, takeCall, PART_CHARS, MAX_STORED_CHARS } from "../src/store.js";

const LIMIT = 2 * 1024 * 1024;
function fakeStorage() {
  const m = new Map();
  const check = (v) => { if (Buffer.byteLength(JSON.stringify(v)) > LIMIT) throw new Error("value too large for Durable Object storage"); };
  return {
    m,
    async get(k) { return m.has(k) ? structuredClone(m.get(k)) : undefined; },
    async put(k, v) {
      if (typeof k === "object") { for (const x of Object.values(k)) check(x); for (const [a, b] of Object.entries(k)) m.set(a, structuredClone(b)); return; }
      check(v); m.set(k, structuredClone(v));
    },
    async delete(k) { for (const x of Array.isArray(k) ? k : [k]) m.delete(x); },
    async list({ prefix }) { return new Map([...m].filter(([k]) => k.startsWith(prefix))); },
  };
}
const card = (i) => ({ ease: 2.5, interval: i % 40, due: 20000 + i, reps: 3, lapses: 0, t: 1_700_000_000_000 + i });
function bigProgress(cards) {
  const p = { version: 2, cards: {}, custom: {}, history: {}, settings: { newPerDay: 12, t: 5 }, streak: { count: 3, lastDay: 20400, best: 9 } };
  for (let i = 0; i < cards; i++) p.cards[`pack-${i % 12}/item-${i}:es-en`] = card(i);
  return p;
}

test("what the browser sends is checked: only the app's own fields, each record small and plain", () => {
  assert.equal(cleanProgress(null), null);
  assert.equal(cleanProgress([]), null);
  assert.equal(cleanProgress({ cards: "x" }), null);
  const c = cleanProgress({
    version: 2,
    cards: { "a/1:es-en": card(1), bad: "text", list: [1], huge: { note: "x".repeat(5000) }, ["k".repeat(300)]: card(2) },
    custom: { c1: { es: "Quiero dos tacos", en: "I'd like two tacos", t: 3 } },
    history: { 20400: 12, 20401: "many", 20402: Infinity },
    minutes: { 20400: 8 },
    settings: { newPerDay: 12, reminders: false, t: 9 },
    streak: { count: 2, lastDay: 20400, best: 5 },
    daily: "today",
    junk: "x".repeat(100000),
    flags: [],
  });
  assert.deepEqual(Object.keys(c.cards), ["a/1:es-en"]);
  assert.deepEqual(c.custom.c1.es, "Quiero dos tacos");
  assert.deepEqual(c.history, { 20400: 12 });
  assert.deepEqual(c.minutes, { 20400: 8 });
  assert.equal(c.settings.reminders, false);
  assert.equal(c.streak.best, 5);
  for (const k of ["junk", "daily", "flags"]) assert.equal(k in c, false, k);
  assert.equal(cleanProgress({ cards: {}, settings: { blob: "x".repeat(5000) } }).settings, undefined);
});

test("ordinary progress is kept as one value, exactly as before", async () => {
  const s = fakeStorage();
  const p = bigProgress(300);
  await saveProgress(s, "es-MX", p);
  assert.deepEqual([...s.m.keys()], ["progress:es-MX"]);
  assert.deepEqual(await loadProgress(s, "es-MX"), p);
  assert.equal(await loadProgress(s, "fr-FR"), null);
});

test("progress too big for one value is kept in parts and read back whole", async () => {
  const s = fakeStorage();
  const p = bigProgress(18000);
  p.custom = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`c${i}`, { es: "ñandú número " + "á".repeat(300), en: "note " + i, t: i }]));
  const chars = JSON.stringify(p).length;
  assert.ok(Buffer.byteLength(JSON.stringify(p)) > LIMIT, "bigger than one value may be");
  await assert.rejects(() => s.put("progress:es-MX", p), /too large/); // what used to happen
  await saveProgress(s, "es-MX", p);
  assert.equal(s.m.get("progress:es-MX:parts"), Math.ceil(chars / PART_CHARS));
  assert.equal(s.m.has("progress:es-MX"), false);
  assert.deepEqual(await loadProgress(s, "es-MX"), p);
  // shrinking again goes back to one value and leaves no parts behind
  const small = bigProgress(10);
  await saveProgress(s, "es-MX", small);
  assert.deepEqual([...s.m.keys()], ["progress:es-MX"]);
  assert.deepEqual(await loadProgress(s, "es-MX"), small);
});

test("a save that moves from one value to parts, or to fewer parts, leaves nothing stale", async () => {
  const s = fakeStorage();
  await saveProgress(s, "es-MX", bigProgress(100));
  await saveProgress(s, "es-MX", bigProgress(18000));
  const many = s.m.get("progress:es-MX:parts");
  assert.ok(many >= 3);
  const fewer = bigProgress(9000);
  await saveProgress(s, "es-MX", fewer);
  const n = s.m.get("progress:es-MX:parts");
  assert.ok(n < many && n >= 2);
  assert.equal([...s.m.keys()].filter((k) => k.includes(":part:")).length, n);
  assert.deepEqual(await loadProgress(s, "es-MX"), fewer);
});

test("merging an upload: checked, merged with what is kept, and refused when it would outgrow the limit", async () => {
  const s = fakeStorage();
  assert.equal(await mergeInto(s, "es-MX", { nope: 1 }), null);
  assert.equal(s.m.size, 0);
  await mergeInto(s, "es-MX", { cards: { "a/1:es-en": { ...card(1), t: 10 } }, history: { 20400: 4 }, extra: "dropped" });
  const merged = await mergeInto(s, "es-MX", { cards: { "a/1:es-en": { ...card(1), reps: 9, t: 20 }, "a/2:es-en": card(2) }, history: { 20400: 2, 20401: 7 } });
  assert.equal(merged.cards["a/1:es-en"].reps, 9, "the newer copy of a card wins");
  assert.deepEqual(Object.keys(merged.cards).sort(), ["a/1:es-en", "a/2:es-en"]);
  assert.deepEqual(merged.history, { 20400: 4, 20401: 7 });
  assert.equal("extra" in merged, false);
  assert.deepEqual(await loadProgress(s, "es-MX"), merged);
  // far too much: refused, and what was kept stays
  const flood = { cards: {} };
  for (let i = 0; i < 20000; i++) flood.cards[`flood/${i}:es-en`] = { ...card(i), pad: "x".repeat(1900) };
  assert.ok(JSON.stringify(flood).length > MAX_STORED_CHARS);
  await assert.rejects(() => mergeInto(s, "es-MX", flood), RangeError);
  assert.deepEqual(await loadProgress(s, "es-MX"), merged);
});

test("daily call counters: limited per day, and earlier days are cleared", async () => {
  const s = fakeStorage();
  assert.equal(await takeCall(s, "chat", "2026-11-08", 2), true);
  assert.equal(await takeCall(s, "chat", "2026-11-08", 2), true);
  assert.equal(await takeCall(s, "chat", "2026-11-08", 2), false);
  assert.equal(await takeCall(s, "tts", "2026-11-08", 5), true);
  assert.equal(await takeCall(s, "chat", "2026-11-09", 2), true);
  assert.deepEqual([...s.m.keys()].sort(), ["chat:2026-11-09", "tts:2026-11-08"]);
});
