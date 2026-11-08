// Spaced repetition: a small SM-2 style scheduler working in whole days.
// Pure functions only, so it can be tested in Node.

export const AGAIN = 0;
export const HARD = 1;
export const GOOD = 2;
export const EASY = 3;

const MIN_EASE = 1.3;
// A reverse card (English -> Spanish) unlocks once the forward card
// reaches this interval, so you recognise a word before producing it.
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
      if (rev) {
        if (rev.due <= today) due.push(revKey);
      } else if (fwd && fwd.interval >= REVERSE_UNLOCK_DAYS) {
        fresh.push({ key: revKey, pack: pack.id });
      }
    }
  }
  // Most overdue first.
  due.sort((a, b) => cards[a].due - cards[b].due);
  return { due, fresh };
}

// Picks up to `limit` new cards, taking reverse cards first (they are
// words you already know) and then round-robin across packs.
export function pickNew(fresh, limit) {
  if (limit <= 0) return [];
  const reverse = fresh.filter((f) => f.key.endsWith(":r")).map((f) => f.key);
  const byPack = new Map();
  for (const f of fresh) {
    if (f.key.endsWith(":r")) continue;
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

// Streak counts consecutive days with at least one finished session.
export function currentStreak(streak, today) {
  if (!streak || streak.lastDay == null) return 0;
  return streak.lastDay >= today - 1 ? streak.count : 0;
}

export function recordSessionDay(streak, today) {
  const s = streak && streak.lastDay != null ? streak : { count: 0, lastDay: null, best: 0 };
  if (s.lastDay === today) return s;
  const count = s.lastDay === today - 1 ? s.count + 1 : 1;
  return { count, lastDay: today, best: Math.max(s.best || 0, count) };
}
