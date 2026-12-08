// What the sync server keeps for one learner, and how. Plain functions over a Durable Object's storage
// (get / put / delete / list), so they can be tested outside Workers.
//
// Two guards:
//  - cleanProgress() checks what the browser sent before it is merged and kept: only the fields the app
//    saves, each record small and plain. Anything else is dropped rather than stored.
//  - saveProgress() never writes one value bigger than Durable Object storage allows (about 2 MB a value).
//    Progress that outgrows one value is cut into parts; loadProgress() puts them back together.
import { mergeProgress } from "../public/js/merge.js";

export const MAX_BODY_CHARS = 3_000_000; // one upload from the browser
export const MAX_STORED_CHARS = 8_000_000; // one learner's merged progress for a language
export const PART_CHARS = 400_000; // per stored value: at most about 1.2 MB even if every character took 3 bytes
const MAX_PARTS = Math.ceil(MAX_STORED_CHARS / PART_CHARS);

// name -> most records kept. Each record is a small object: a card's schedule, a saved phrase, a lesson's score.
const RECORD_MAPS = { cards: 20000, flags: 5000, listening: 2000, talks: 2000, grammar: 2000, custom: 5000 };
const NUMBER_MAPS = { history: 5000, minutes: 5000 }; // day -> count
const SMALL_OBJECTS = { settings: 4000, streak: 500, daily: 500 }; // name -> most characters as JSON
const MAX_KEY_CHARS = 200;
const MAX_RECORD_CHARS = 2000;

const isPlain = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const jsonChars = (v) => {
  try {
    return JSON.stringify(v).length;
  } catch {
    return Infinity;
  }
};

// Returns the usable part of what the browser sent, or null when it isn't progress at all.
export function cleanProgress(p) {
  if (!isPlain(p) || !isPlain(p.cards)) return null;
  const out = {};
  if (Number.isFinite(p.version)) out.version = p.version;
  for (const [name, max] of Object.entries(RECORD_MAPS)) {
    if (!isPlain(p[name])) continue;
    const kept = {};
    let n = 0;
    for (const [k, v] of Object.entries(p[name])) {
      if (n >= max) break;
      if (k.length > MAX_KEY_CHARS || !isPlain(v) || jsonChars(v) > MAX_RECORD_CHARS) continue;
      kept[k] = v;
      n++;
    }
    out[name] = kept;
  }
  for (const [name, max] of Object.entries(NUMBER_MAPS)) {
    if (!isPlain(p[name])) continue;
    const kept = {};
    let n = 0;
    for (const [k, v] of Object.entries(p[name])) {
      if (n >= max) break;
      if (k.length > 20 || typeof v !== "number" || !Number.isFinite(v)) continue;
      kept[k] = v;
      n++;
    }
    out[name] = kept;
  }
  for (const [name, max] of Object.entries(SMALL_OBJECTS)) {
    if (isPlain(p[name]) && jsonChars(p[name]) <= max) out[name] = p[name];
  }
  return out;
}

const mainKey = (lang) => `progress:${lang}`;
const partsKey = (lang) => `progress:${lang}:parts`;
const partKey = (lang, i) => `progress:${lang}:part:${i}`;

export async function loadProgress(storage, lang) {
  const parts = await storage.get(partsKey(lang));
  if (!Number.isInteger(parts) || parts < 1 || parts > MAX_PARTS) return (await storage.get(mainKey(lang))) || null;
  let text = "";
  for (let i = 0; i < parts; i++) {
    const piece = await storage.get(partKey(lang, i));
    if (typeof piece !== "string") return (await storage.get(mainKey(lang))) || null; // a part is missing: fall back to the last whole copy
    text += piece;
  }
  try {
    return JSON.parse(text);
  } catch {
    return (await storage.get(mainKey(lang))) || null;
  }
}

// Throws RangeError("too large") when the progress is past MAX_STORED_CHARS; nothing is written then.
export async function saveProgress(storage, lang, progress) {
  const text = JSON.stringify(progress);
  if (text.length > MAX_STORED_CHARS) throw new RangeError("too large");
  const before = (await storage.get(partsKey(lang))) || 0;
  if (text.length <= PART_CHARS) {
    // The usual case: one value, as before.
    await storage.put(mainKey(lang), progress);
    if (before) await storage.delete([partsKey(lang), ...Array.from({ length: before }, (_, i) => partKey(lang, i))]);
    return;
  }
  const pieces = {};
  let n = 0;
  for (let at = 0; at < text.length; at += PART_CHARS) pieces[partKey(lang, n++)] = text.slice(at, at + PART_CHARS);
  // The parts first, then their count: a reader sees the new count only once every part is there.
  await storage.put(pieces);
  await storage.put(partsKey(lang), n);
  const stale = [mainKey(lang), ...Array.from({ length: Math.max(0, before - n) }, (_, i) => partKey(lang, n + i))];
  await storage.delete(stale);
}

// Merges an upload into what is kept and returns the result, or null when the upload isn't progress.
export async function mergeInto(storage, lang, incoming) {
  const clean = cleanProgress(incoming);
  if (!clean) return null;
  const merged = mergeProgress(await loadProgress(storage, lang), clean);
  await saveProgress(storage, lang, merged);
  return merged;
}

// Counts paid use per kind per day so a bug cannot run up a bill. Earlier days' counters are removed.
// wants: [{ kind, limit, amount }]. Either every counter has room for its amount and all are taken, or none is
// (false). A limit that is not a whole number of 0 or more refuses: a broken setting never means "no limit".
// Inside a Durable Object these reads and writes run with no other request in between, so two requests at once
// cannot both take the last of a limit.
export async function takeQuota(storage, day, wants) {
  const rows = [];
  for (const { kind, limit, amount = 1 } of wants) {
    if (!Number.isSafeInteger(limit) || limit < 0 || !Number.isSafeInteger(amount) || amount < 0) return false;
    const key = `${kind}:${day}`;
    const used = (await storage.get(key)) || 0;
    if (used + amount > limit) return false;
    rows.push({ kind, key, used, next: used + amount });
  }
  for (const { kind, key, used } of rows) {
    if (used) continue;
    const old = [...(await storage.list({ prefix: `${kind}:` })).keys()].filter((k) => k !== key);
    if (old.length) await storage.delete(old.slice(0, 128));
  }
  if (rows.length) await storage.put(Object.fromEntries(rows.map((r) => [r.key, r.next])));
  return true;
}

// One paid call of one kind.
export const takeCall = (storage, kind, day, limit) => takeQuota(storage, day, [{ kind, limit, amount: 1 }]);
