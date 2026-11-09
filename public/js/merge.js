// Merges two copies of a learner's progress (phone and computer) without
// losing work done on either. Used by the browser and the sync server.

const newer = (a, b) => ((b?.t || 0) > (a?.t || 0) ? b : a);

function mergeById(a = {}, b = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = k in out ? newer(out[k], v) : v;
  return out;
}

function mergeStreak(a, b) {
  if (!a || a.lastDay == null) return b || a;
  if (!b || b.lastDay == null) return a;
  let pick = a.lastDay === b.lastDay ? (a.count >= b.count ? a : b) : a.lastDay > b.lastDay ? a : b;
  return { ...pick, best: Math.max(a.best || 0, b.best || 0, pick.count || 0) };
}

function mergeDaily(a, b) {
  if (!a || a.day == null) return b || a;
  if (!b || b.day == null) return a;
  if (a.day !== b.day) return a.day > b.day ? a : b;
  return { day: a.day, newCount: Math.max(a.newCount, b.newCount), reviewed: Math.max(a.reviewed, b.reviewed) };
}

function mergeHistory(a = {}, b = {}) {
  const out = { ...a };
  for (const [day, n] of Object.entries(b)) out[day] = Math.max(out[day] || 0, n);
  return out;
}

export function mergeProgress(a, b) {
  if (!a) return b;
  if (!b) return a;
  return {
    ...a,
    version: Math.max(a.version || 1, b.version || 1),
    cards: mergeById(a.cards, b.cards),
    flags: mergeById(a.flags, b.flags),
    listening: mergeById(a.listening, b.listening),
    talks: mergeById(a.talks, b.talks),
    grammar: mergeById(a.grammar, b.grammar),
    custom: mergeById(a.custom, b.custom),
    minutes: mergeHistory(a.minutes, b.minutes),
    settings: newer(a.settings, b.settings),
    streak: mergeStreak(a.streak, b.streak),
    daily: mergeDaily(a.daily, b.daily),
    history: mergeHistory(a.history, b.history),
  };
}
