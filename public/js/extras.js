// Helpers for "My mistakes", trip mode, progress stats and the phrasebook.
// Pure functions, so they can be tested in Node.

export const MINE = "mine";

export function itemId(es) {
  return String(es)
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

// Adds a corrected sentence from a conversation to the learner's own cards.
// Returns the updated custom map (unchanged if it was already there).
export function addMistake(custom, { corrected, english, explanation, original }, now = Date.now()) {
  const id = itemId(corrected);
  if (!id || !english) return custom;
  if (custom[id] && !custom[id].deleted) return custom;
  const note = [explanation, original && original !== corrected ? `You said: ${original}` : ""].filter(Boolean).join(" · ");
  return { ...custom, [id]: { es: corrected, en: english, note, from: "conversation", t: now } };
}

// The virtual pack built from the learner's own cards.
export function minePack(custom = {}) {
  const items = Object.entries(custom)
    .filter(([, c]) => !c.deleted)
    .map(([id, c]) => ({ id, es: c.es, en: c.en, note: c.note }));
  return { id: MINE, title: "My mistakes", kind: "phrases", items, byId: new Map(items.map((i) => [i.id, i])) };
}

// Packs to favor for new cards when a trip is coming up.
export const TRIP_PACKS = {
  mexico: ["essentials", "getting-around", "food-lodging", "shopping-money", "health-emergencies", "core"],
  florida: ["essentials", "florida", "small-talk", "food-lodging", "health-emergencies", "core"],
};

export function tripDaysLeft(trip, todayNum) {
  if (!trip?.date) return null;
  const [y, m, d] = trip.date.split("-").map(Number);
  if (!y || !m || !d) return null;
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000) - todayNum;
}

// Within 90 days of a trip, new cards come only from that trip's packs (and
// the learner's own mistakes) until those run out.
export function applyTrip(fresh, trip, todayNum) {
  const left = tripDaysLeft(trip, todayNum);
  if (left === null || left < 0 || left > 90) return fresh;
  const wanted = new Set([...(TRIP_PACKS[trip.place] || []), MINE]);
  const focused = fresh.filter((f) => wanted.has(f.pack));
  if (!focused.length) return fresh;
  // Trip order decides which pack is learned first.
  const order = [MINE, ...(TRIP_PACKS[trip.place] || [])];
  return focused.sort((a, b) => order.indexOf(a.pack) - order.indexOf(b.pack));
}

// Lesson order: new phrases come from one phrase pack at a time (the first
// in `fresh` that still has unseen phrases), alongside the word packs and
// the learner's own mistakes. Unlocked reverse and fill-in cards always pass.
export function focusNew(fresh, isWords) {
  const open = (f) => !f.key.endsWith(":f") || f.pack === MINE || isWords(f.pack);
  const current = fresh.find((f) => !open(f))?.pack;
  return current ? fresh.filter((f) => open(f) || f.pack === current) : fresh;
}

// A conversation or listening scene names what it draws on in `needs`:
// "pack" or "pack/Section". It is ready once this many of those phrases
// have been studied (or all of them, in a smaller section).
export const READY_AFTER = 8;

export function readiness(needs, packsById, cards) {
  const [packId, section] = String(needs || "").split("/");
  const pack = packsById[packId];
  if (!pack) return { ready: true, left: 0 };
  const items = pack.items.filter((it) => !section || it.section === section);
  const studied = items.filter((it) => cards[`${pack.id}/${it.id}:f`]).length;
  const left = Math.max(0, Math.min(READY_AFTER, items.length) - studied);
  return { ready: left === 0, left, title: pack.title || pack.id };
}

// The next scene to offer: only ones the learner is ready for, least
// recently done first, then in lesson order. Undefined when none is ready.
export function pickReady(scenes, lastDone, packsById, cards) {
  return scenes
    .filter((s) => readiness(s.needs, packsById, cards).ready)
    .sort((a, b) => (lastDone[a.id]?.t || 0) - (lastDone[b.id]?.t || 0))[0];
}

// Moves a card forward so a phrase that speech checking caught you on comes
// back tomorrow instead of in weeks.
export function bringForward(card, todayNum, now = Date.now()) {
  if (!card || card.due <= todayNum + 1) return card;
  return { ...card, due: todayNum + 1, t: now };
}

export const MILESTONES = [
  { label: "Basic conversation for travel", from: 150, to: 200 },
  { label: "Professional working proficiency", from: 600, to: 750 },
];

export function practiceStats(minutes = {}, todayNum) {
  const totalMin = Object.values(minutes).reduce((a, b) => a + b, 0);
  const last = (n) => {
    let sum = 0;
    for (let d = todayNum - n + 1; d <= todayNum; d++) sum += minutes[d] || 0;
    return sum;
  };
  const week = [];
  for (let d = todayNum - 6; d <= todayNum; d++) week.push({ day: d, minutes: minutes[d] || 0 });
  const pace30 = last(30) / 30; // minutes per day
  let activeDays30 = 0;
  for (let d = todayNum - 29; d <= todayNum; d++) if (minutes[d]) activeDays30++;
  const hours = totalMin / 60;
  const projections = MILESTONES.map((m) => {
    const remaining = Math.max(0, m.from - hours);
    // Needs a week of practice before a projection means anything.
    const days = pace30 > 0 && activeDays30 >= 7 ? Math.ceil((remaining * 60) / pace30) : null;
    return { ...m, pct: Math.min(100, (hours / m.from) * 100), daysToStart: remaining === 0 ? 0 : days };
  });
  return { totalMin, hours, week, last7: last(7), pace30, activeDays30, projections };
}

// Phrasebook search across every pack: accents and case don't matter.
const fold = (s) => String(s).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

export function searchPhrases(packList, query, limit = 60) {
  const q = fold(query).trim();
  if (!q) return [];
  const words = q.split(/\s+/);
  const out = [];
  for (const p of packList) {
    for (const it of p.items) {
      const hay = fold(`${it.es} ${it.en} ${it.note || ""}`);
      if (words.every((w) => hay.includes(w))) {
        const starts = fold(it.es).startsWith(q) || fold(it.en).startsWith(q);
        out.push({ ...it, pack: p.title, rank: starts ? 0 : 1 });
      }
    }
  }
  return out.sort((a, b) => a.rank - b.rank || a.es.length - b.es.length).slice(0, limit);
}

// Difficulty follows what the learner actually knows: forward cards that
// have reached a four-day interval. A level can also be fixed in Settings.
export const LEVELS = [
  { n: 1, name: "Beginner", until: 100 },
  { n: 2, name: "Intermediate", until: 350 },
  { n: 3, name: "Advanced", until: null },
];
// Beginners meet at most this many new cards a day, whatever the setting.
export const BEGINNER_NEW = 8;

export function levelFor(cards, override) {
  const known = Object.entries(cards).filter(([k, c]) => k.endsWith(":f") && c.interval >= 4).length;
  const auto = LEVELS.find((l) => l.until === null || known < l.until);
  const level = LEVELS.find((l) => l.n === Number(override)) || auto;
  return { n: level.n, name: level.name, known, fixed: level !== auto || Number(override) === auto.n, toNext: level.until === null ? null : Math.max(0, level.until - known) };
}
