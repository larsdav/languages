// Spaced repetition: a small SM-2 style scheduler working in whole days.
// Pure functions only, so it can be tested in Node.
import { clozeWord } from "./cloze.js";

export const AGAIN = 0;
export const HARD = 1;
export const GOOD = 2;
export const EASY = 3;

const MIN_EASE = 1.3;
// A reverse card (English -> Spanish), and for phrases a fill-in-the-blank
// card, unlocks once the forward card reaches this interval, so you
// recognise something before producing it.
export const REVERSE_UNLOCK_DAYS = 4;

export function dayNumber(date = new Date()) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
}

export function newCard() {
  return { reps: 0, lapses: 0, ease: 2.5, interval: 0, due: null };
}

// Returns the updated card. `today` is a day number.
export function schedule(card, grade, today) {
  const c = { ...card };
  if (grade === AGAIN) {
    if (c.reps > 0) c.lapses += 1;
    c.ease = Math.max(MIN_EASE, c.ease - 0.2);
    c.interval = 0;
    c.due = today; // stays in today's session
    c.reps += 1;
    return c;
  }
  let interval;
  if (grade === HARD) {
    interval = Math.max(1, Math.round(c.interval * 1.2));
    c.ease = Math.max(MIN_EASE, c.ease - 0.15);
  } else if (grade === GOOD) {
    interval = c.interval === 0 ? 1 : c.interval === 1 ? 3 : Math.round(c.interval * c.ease);
  } else {
    interval = c.interval === 0 ? 4 : Math.round(Math.max(c.interval, 1) * c.ease * 1.3);
    c.ease += 0.15;
  }
  c.interval = Math.max(interval, 1);
  c.due = today + c.interval;
  c.reps += 1;
  return c;
}

export function previewIntervals(card, today) {
  return [AGAIN, HARD, GOOD, EASY].map((g) => schedule(card, g, today).interval);
}

export function formatInterval(days) {
  if (days <= 0) return "now";
  if (days === 1) return "1 day";
  if (days < 30) return `${days} days`;
  if (days < 365) return `${Math.round(days / 30)} mo`;
  return `${(days / 365).toFixed(1)} yr`;
}

export const cardKey = (packId, itemId, dir) => `${packId}/${itemId}:${dir}`;

// packs: [{ id, items: [{ id }] }] in priority order.
// cards: { [cardKey]: card }
// Returns the keys of due reviews and of new cards that could be introduced.
export function collect(packs, cards, today) {
  const due = [];
  const fresh = [];
  for (const pack of packs) {
    for (const item of pack.items) {
      const fwdKey = cardKey(pack.id, item.id, "f");
      const revKey = cardKey(pack.id, item.id, "r");
      const fwd = cards[fwdKey];
      const rev = cards[revKey];
      if (!fwd) fresh.push({ key: fwdKey, pack: pack.id });
      else if (fwd.due <= today) due.push(fwdKey);
      const followUps = [revKey];
      if (pack.kind === "phrases" && clozeWord(item.es)) followUps.push(cardKey(pack.id, item.id, "c"));
      for (const key of followUps) {
        const c = cards[key];
        if (c) {
          if (c.due <= today) due.push(key);
        } else if (fwd && fwd.interval >= REVERSE_UNLOCK_DAYS) {
          fresh.push({ key, pack: pack.id });
        }
      }
    }
  }
  // Most overdue first.
  due.sort((a, b) => cards[a].due - cards[b].due);
  return { due, fresh };
}

const isFollowUp = (key) => !key.endsWith(":f");

// Picks up to `limit` new cards, taking unlocked reverse and fill-in cards
// first (they build on things you know) and then round-robin across packs.
export function pickNew(fresh, limit) {
  if (limit <= 0) return [];
  const reverse = fresh.filter((f) => isFollowUp(f.key)).map((f) => f.key);
  const byPack = new Map();
  for (const f of fresh) {
    if (isFollowUp(f.key)) continue;
    if (!byPack.has(f.pack)) byPack.set(f.pack, []);
    byPack.get(f.pack).push(f.key);
  }
  const out = reverse.slice(0, Math.ceil(limit / 2));
  const queues = [...byPack.values()];
  while (out.length < limit && queues.some((q) => q.length)) {
    for (const q of queues) {
      if (q.length && out.length < limit) out.push(q.shift());
    }
  }
  return out;
}

// Streak counts consecutive days with at least one finished session. One missed day a week is forgiven (a
// "grace day", for travel days and the like): the streak carries on if you practice the day after. `graceDay`
// is the missed day the grace was last spent on.
export const GRACE_EVERY_DAYS = 7;
const graceReady = (s, today) => s.graceDay == null || today - s.graceDay > GRACE_EVERY_DAYS;

// True when yesterday was missed and the grace day is what keeps the streak alive today.
export function streakOnGrace(streak, today) {
  return !!streak && streak.lastDay === today - 2 && streak.count > 0 && graceReady(streak, today);
}

export function currentStreak(streak, today) {
  if (!streak || streak.lastDay == null) return 0;
  return streak.lastDay >= today - 1 || streakOnGrace(streak, today) ? streak.count : 0;
}

export function recordSessionDay(streak, today) {
  const s = streak && streak.lastDay != null ? streak : { count: 0, lastDay: null, best: 0 };
  if (s.lastDay === today) return s;
  const grace = streakOnGrace(s, today);
  const count = s.lastDay === today - 1 || grace ? s.count + 1 : 1;
  const out = { count, lastDay: today, best: Math.max(s.best || 0, count) };
  if (grace) out.graceDay = today - 1;
  else if (s.graceDay != null) out.graceDay = s.graceDay;
  return out;
}
