// Compares what the learner meant to say with what speech-to-text heard.

export function normalize(s) {
  return String(s)
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

// Marks each word of the target as heard or missed, using the longest
// common subsequence so one wrong word does not throw off the rest.
// Accents are ignored: speech-to-text often drops them.
export function compareSpeech(target, heard) {
  const shown = String(target).replace(/…/g, " ").split(/\s+/).filter(Boolean);
  const t = shown.map((w) => normalize(w).join(""));
  const h = normalize(heard);
  const n = t.length;
  const m = h.length;
  const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      L[i][j] = t[i] && t[i] === h[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    }
  }
  const words = [];
  let i = 0;
  let j = 0;
  while (i < n) {
    if (!t[i]) {
      words.push({ word: shown[i], ok: true });
      i++;
    } else if (j < m && t[i] === h[j]) {
      words.push({ word: shown[i], ok: true });
      i++;
      j++;
    } else if (j < m && L[i][j + 1] >= L[i + 1][j]) {
      j++;
    } else {
      words.push({ word: shown[i], ok: false });
      i++;
    }
  }
  const scored = words.filter((w, k) => t[k]);
  const ok = scored.filter((w) => w.ok).length;
  return { words, score: scored.length ? ok / scored.length : 0 };
}

export function verdict(score) {
  if (score >= 0.999) return { label: "¡Perfecto!", tone: "good" };
  if (score >= 0.75) return { label: "¡Muy bien! Almost all of it came through.", tone: "good" };
  if (score >= 0.4) return { label: "Getting there. Listen again and try the missed words.", tone: "mid" };
  return { label: "The app didn't catch much. Try again a little slower and closer to the mic.", tone: "low" };
}
