// Fill-in-the-blank: picks the word to hide from a phrase.

const SKIP = new Set(["por", "para", "con", "que", "los", "las", "una", "uno", "del", "este", "esta", "est", "favor"]);

// Returns { before, word, after } or null when the phrase is too short.
export function clozeWord(es) {
  const tokens = [...String(es).matchAll(/[\p{L}]+/gu)];
  if (tokens.length < 2) return null;
  let best = null;
  for (const t of tokens) {
    const w = t[0];
    if (w.length < 3 || SKIP.has(w.toLowerCase())) continue;
    if (!best || w.length > best[0].length) best = t;
  }
  if (!best) return null;
  return { before: es.slice(0, best.index), word: best[0], after: es.slice(best.index + best[0].length) };
}
