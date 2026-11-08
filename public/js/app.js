import * as srs from "./srs.js";
import { speak, stopSpeaking, spanishVoices, speechSupported } from "./speech.js";

const APP_NAME = "Spanish Practice"; // working name until one is chosen
const STORE_KEY = "lp:v1";
const SHORT_DAY = { maxCards: 20, maxMinutes: 6, maxNew: 3, repeats: 3 };
const FULL_DAY = { maxCards: 250, maxMinutes: 25, repeats: 6 };

const $app = document.getElementById("app");
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---------- state ----------

let lang = null; // language metadata
let packs = {}; // id -> { ...meta, items, byId }
let progress = null;
let session = null;

function defaultProgress() {
  return {
    version: 1,
    cards: {},
    streak: { count: 0, lastDay: null, best: 0 },
    daily: { day: null, newCount: 0, reviewed: 0 },
    history: {},
    flags: {},
    settings: { newPerDay: 12, autoPlay: true, rate: 0.9, voiceURI: null, enabledPacks: {} },
  };
}

function load() {
  try {
    const raw = localStorage.getItem(`${STORE_KEY}:${lang.code}`);
    if (raw) {
      const p = JSON.parse(raw);
      const d = defaultProgress();
      return { ...d, ...p, settings: { ...d.settings, ...p.settings } };
    }
  } catch (e) {
    console.warn("Could not read saved progress", e);
  }
  return defaultProgress();
}

function save() {
  try {
    localStorage.setItem(`${STORE_KEY}:${lang.code}`, JSON.stringify(progress));
  } catch (e) {
    console.warn("Could not save progress", e);
  }
}

function today() {
  return srs.dayNumber();
}

function daily() {
  const t = today();
  if (progress.daily.day !== t) progress.daily = { day: t, newCount: 0, reviewed: 0 };
  return progress.daily;
}

function enabledPacks() {
  return lang.packs
    .filter((p) => progress.settings.enabledPacks[p.id] ?? p.defaultEnabled)
    .map((p) => packs[p.id]);
}

function itemFor(key) {
  const [packId, rest] = key.split("/");
  const [itemId, dir] = rest.split(":");
  const pack = packs[packId];
  return { pack, item: pack.byId.get(itemId), dir };
}

function counts() {
  const { due, fresh } = srs.collect(enabledPacks(), progress.cards, today());
  const newLeft = Math.max(0, progress.settings.newPerDay - daily().newCount);
  return { due: due.length, newToday: Math.min(newLeft, fresh.length), fresh: fresh.length };
}

function speakEs(text, slow = false) {
  const rate = progress.settings.rate * (slow ? 0.7 : 1);
  speak(text, { langs: [lang.speechLang, ...lang.speechFallbacks], voiceURI: progress.settings.voiceURI, rate });
}

// ---------- views ----------

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function audioButtons(es) {
  return `<div class="row center"><button class="icon" data-say="${esc(es)}" aria-label="Play Spanish">🔊</button><button class="icon" data-slow="${esc(es)}" aria-label="Play slowly">🐢</button></div>`;
}

function render(html) {
  stopSpeaking();
  $app.innerHTML = html;
  window.scrollTo(0, 0);
}

function header(back = false) {
  return `<header class="top">
    ${back ? `<button class="link" data-go="home" aria-label="Back to home">← Home</button>` : `<span class="brand">${esc(APP_NAME)}</span>`}
    <span class="lang">${esc(lang.name)}</span>
  </header>`;
}

function homeView() {
  const c = counts();
  const streak = srs.currentStreak(progress.streak, today());
  const doneToday = progress.streak.lastDay === today();
  const seen = Object.keys(progress.cards).length;
  render(`${header()}
  <main class="home">
    <section class="stats" aria-label="Today">
      <div class="stat"><span class="num">${streak}</span><span class="label">day streak${doneToday ? " ✓" : ""}</span></div>
      <div class="stat"><span class="num">${c.due}</span><span class="label">cards due today</span></div>
      <div class="stat"><span class="num">${c.newToday}</span><span class="label">new cards today</span></div>
    </section>
    ${doneToday ? `<p class="note good">Today's practice is done. Extra sessions still help.</p>` : ""}
    <div class="actions">
      <button class="primary big" data-start="full">Start session<small>20 to 30 minutes</small></button>
      <button class="secondary big" data-start="short">Short day<small>About 8 minutes, keeps the streak</small></button>
    </div>
    <nav class="menu">
      <button class="link" data-go="packs">Word packs</button>
      <button class="link" data-go="settings">Settings</button>
    </nav>
    <p class="muted small">${plural(seen, "card")} studied · best streak ${plural(progress.streak.best || 0, "day")}</p>
    ${speechSupported() ? "" : `<p class="note warn">This browser cannot speak. Try Safari or Chrome to hear the audio.</p>`}
  </main>`);
}

function packsView() {
  const rows = lang.packs
    .map((meta) => {
      const p = packs[meta.id];
      const on = progress.settings.enabledPacks[meta.id] ?? meta.defaultEnabled;
      const started = p.items.filter((it) => progress.cards[srs.cardKey(p.id, it.id, "f")]).length;
      const pct = Math.round((started / p.items.length) * 100);
      return `<li class="pack">
        <label class="toggle">
          <input type="checkbox" data-pack="${esc(meta.id)}" ${on ? "checked" : ""}>
          <span><strong>${esc(meta.title)}</strong> <span class="muted">${p.items.length} ${meta.kind}</span><br>
          <span class="small">${esc(meta.description)}</span></span>
        </label>
        <div class="bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(meta.title)} started"><span style="width:${pct}%"></span></div>
        <span class="small muted">${started} of ${p.items.length} started</span>
      </li>`;
    })
    .join("");
  render(`${header(true)}
  <main>
    <h1>Word packs</h1>
    <p class="muted">New cards are drawn from the switched-on packs in turn. More packs (food and lodging, shopping, health) arrive in later phases.</p>
    <ul class="packs">${rows}</ul>
  </main>`);
  $app.querySelectorAll("[data-pack]").forEach((el) =>
    el.addEventListener("change", () => {
      progress.settings.enabledPacks[el.dataset.pack] = el.checked;
      save();
    }),
  );
}

async function settingsView() {
  const s = progress.settings;
  const flagged = Object.entries(progress.flags);
  render(`${header(true)}
  <main class="settings">
    <h1>Settings</h1>
    <label class="field">New cards per day
      <select id="newPerDay">${[5, 8, 12, 15, 20, 30].map((n) => `<option ${n === s.newPerDay ? "selected" : ""}>${n}</option>`).join("")}</select>
    </label>
    <label class="field">Voice <select id="voice"><option value="">Best available</option></select></label>
    <label class="field">Speed <input id="rate" type="range" min="0.5" max="1.2" step="0.05" value="${s.rate}"><span id="rateVal">${s.rate}</span></label>
    <button class="secondary" id="testVoice">Test voice</button>
    <label class="toggle"><input type="checkbox" id="autoPlay" ${s.autoPlay ? "checked" : ""}><span>Play Spanish audio automatically</span></label>

    <h2>Flagged phrases (${flagged.length})</h2>
    ${
      flagged.length
        ? `<ul class="flags">${flagged.map(([k, f]) => `<li><strong>${esc(f.es)}</strong> — ${esc(f.en)} <button class="link" data-unflag="${esc(k)}">Remove</button></li>`).join("")}</ul>
           <button class="secondary" id="copyFlags">Copy list</button>`
        : `<p class="muted">Tap “Flag” on any card you doubt and it will be listed here for checking.</p>`
    }

    <h2>Your progress</h2>
    <p class="muted small">Progress is saved in this browser. Sync between phone and computer comes in Phase 2; until then you can move it with a file.</p>
    <div class="row">
      <button class="secondary" id="export">Download progress</button>
      <label class="secondary filebtn">Load progress<input type="file" id="import" accept="application/json"></label>
    </div>
    <button class="danger" id="reset">Reset all progress</button>
  </main>`);

  const voiceSel = document.getElementById("voice");
  const voices = await spanishVoices([lang.speechLang, ...lang.speechFallbacks]);
  voiceSel.insertAdjacentHTML(
    "beforeend",
    voices.map((v) => `<option value="${esc(v.voiceURI)}" ${v.voiceURI === s.voiceURI ? "selected" : ""}>${esc(v.name)} (${esc(v.lang)})</option>`).join(""),
  );
  if (!voices.length) voiceSel.insertAdjacentHTML("afterend", `<span class="small warn">No Spanish voice found on this device.</span>`);

  const bind = (id, ev, fn) => document.getElementById(id)?.addEventListener(ev, fn);
  bind("newPerDay", "change", (e) => ((s.newPerDay = Number(e.target.value)), save()));
  bind("voice", "change", (e) => ((s.voiceURI = e.target.value || null), save()));
  bind("rate", "input", (e) => {
    s.rate = Number(e.target.value);
    document.getElementById("rateVal").textContent = s.rate.toFixed(2);
    save();
  });
  bind("testVoice", "click", () => speakEs("Hola, ¿cómo estás? Vamos a practicar español."));
  bind("autoPlay", "change", (e) => ((s.autoPlay = e.target.checked), save()));
  $app.querySelectorAll("[data-unflag]").forEach((b) =>
    b.addEventListener("click", () => {
      delete progress.flags[b.dataset.unflag];
      save();
      settingsView();
    }),
  );
  bind("copyFlags", "click", async (e) => {
    const text = flagged.map(([k, f]) => `${f.es} | ${f.en}   (${k})`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      e.target.textContent = "Copied";
    } catch {
      prompt("Copy this list:", text);
    }
  });
  bind("export", "click", () => {
    const blob = new Blob([JSON.stringify({ lang: lang.code, progress }, null, 1)], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(blob),
      download: `spanish-progress-${new Date().toISOString().slice(0, 10)}.json`,
    });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  bind("import", "change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.lang !== lang.code || !data.progress?.cards) throw new Error("not a progress file for this language");
      if (!confirm("Replace the progress in this browser with the file?")) return;
      progress = { ...defaultProgress(), ...data.progress };
      save();
      homeView();
    } catch (err) {
      alert(`Could not load that file: ${err.message}`);
    }
  });
  bind("reset", "click", () => {
    if (confirm("Delete all progress, streak and flags in this browser? This cannot be undone.")) {
      progress = defaultProgress();
      save();
      homeView();
    }
  });
}

// ---------- session ----------

function startSession(mode) {
  const cfg = mode === "short" ? SHORT_DAY : FULL_DAY;
  const t = today();
  const { due, fresh } = srs.collect(enabledPacks(), progress.cards, t);
  const newLeft = Math.max(0, progress.settings.newPerDay - daily().newCount);
  const newLimit = mode === "short" ? Math.min(SHORT_DAY.maxNew, newLeft) : newLeft;
  const reviews = due.slice(0, Math.max(0, cfg.maxCards - newLimit));
  const fresh_ = srs.pickNew(fresh, Math.min(newLimit, cfg.maxCards - reviews.length));
  // Spread new cards through the reviews.
  const queue = [...reviews];
  fresh_.forEach((k, i) => queue.splice(Math.min(queue.length, Math.round(((i + 1) * queue.length) / (fresh_.length + 1)) + i), 0, k));
  session = { mode, cfg, queue, newKeys: new Set(fresh_), started: Date.now(), graded: 0, again: 0, learned: 0, revealed: false };
  if (!queue.length) return repeatView();
  cardView();
}

function timeUp() {
  return Date.now() - session.started > session.cfg.maxMinutes * 60000;
}

function cardView() {
  if (!session.queue.length || (session.graded > 0 && timeUp() && !session.revealed)) return repeatView();
  const key = session.queue[0];
  const { pack, item, dir } = itemFor(key);
  if (!item) {
    // The item was removed from its pack; drop the orphaned card.
    session.queue.shift();
    return cardView();
  }
  const card = progress.cards[key] || srs.newCard();
  const isNew = !progress.cards[key];
  const front = dir === "f" ? item.es : item.en;
  const back = dir === "f" ? item.en : item.es;
  const flagged = !!progress.flags[`${pack.id}/${item.id}`];
  const intervals = srs.previewIntervals(card, today());
  const labels = ["Again", "Hard", "Good", "Easy"];
  const r = session.revealed;

  render(`<header class="top">
      <button class="link" id="quit">✕ Finish</button>
      <span class="small muted">${session.queue.length} left${session.mode === "short" ? " · short day" : ""}</span>
    </header>
    <main class="card-wrap">
      <article class="card ${dir === "r" ? "reverse" : ""}" aria-live="polite">
        <div class="tags">${isNew ? `<span class="tag new">New</span>` : ""}<span class="tag">${esc(pack.title)}</span>${dir === "r" ? `<span class="tag">Say it in Spanish</span>` : ""}</div>
        <p class="prompt" lang="${dir === "f" ? esc(lang.code) : "en"}">${esc(front)}</p>
        ${dir === "f" ? audioButtons(item.es) : ""}
        ${
          r
            ? `<hr><p class="answer" lang="${dir === "r" ? esc(lang.code) : "en"}">${esc(back)}</p>
               ${dir === "r" ? audioButtons(item.es) : ""}
               ${item.note ? `<p class="hint">${esc(item.note)}</p>` : ""}
               <button class="link flag ${flagged ? "on" : ""}" id="flag">${flagged ? "⚑ Flagged for review" : "⚐ Flag this card"}</button>`
            : ""
        }
      </article>
      ${
        r
          ? `<div class="grades">${labels
              .map((l, g) => `<button class="grade g${g}" data-grade="${g}"><strong>${l}</strong><small>${srs.formatInterval(intervals[g])}</small></button>`)
              .join("")}</div>`
          : `<button class="primary big" id="reveal">Show answer</button>
             <p class="small muted center">${dir === "f" ? "Say what it means, then check." : "Say it aloud in Spanish, then check."}</p>`
      }
    </main>`);

  if (progress.settings.autoPlay && (dir === "f" ? !r : r)) setTimeout(() => speakEs(item.es), 150);

  document.getElementById("quit").onclick = () => doneView();
  document.getElementById("reveal")?.addEventListener("click", () => {
    session.revealed = true;
    cardView();
  });
  document.getElementById("flag")?.addEventListener("click", () => {
    const fk = `${pack.id}/${item.id}`;
    if (progress.flags[fk]) delete progress.flags[fk];
    else progress.flags[fk] = { es: item.es, en: item.en, at: new Date().toISOString().slice(0, 10) };
    save();
    cardView();
  });
  $app.querySelectorAll("[data-grade]").forEach((b) => b.addEventListener("click", () => grade(Number(b.dataset.grade))));
}

function grade(g) {
  const key = session.queue.shift();
  const before = progress.cards[key];
  const after = srs.schedule(before || srs.newCard(), g, today());
  progress.cards[key] = after;
  const d = daily();
  if (!before) d.newCount += 1;
  d.reviewed += 1;
  progress.history[today()] = (progress.history[today()] || 0) + 1;
  session.graded += 1;
  if (g === srs.AGAIN) {
    session.again += 1;
    session.queue.splice(Math.min(3, session.queue.length), 0, key);
  } else if (session.newKeys.has(key)) {
    session.learned += 1;
  }
  session.revealed = false;
  save();
  cardView();
}

// Listen and repeat: the Phase 1 speaking exercise. Phase 2 adds
// speech-to-text so the app can show what it heard.
function repeatPool() {
  const phrasePacks = enabledPacks().filter((p) => p.kind === "phrases");
  const started = [];
  const unstarted = [];
  for (const p of phrasePacks) {
    for (const it of p.items) (progress.cards[srs.cardKey(p.id, it.id, "f")] ? started : unstarted).push(it);
  }
  const shuffled = started.sort(() => Math.random() - 0.5);
  return [...shuffled, ...unstarted].slice(0, session.cfg.repeats);
}

function repeatView() {
  if (!session.repeat) session.repeat = { items: repeatPool(), i: 0 };
  const { items, i } = session.repeat;
  if (i >= items.length) return doneView();
  const it = items[i];
  render(`<header class="top">
      <button class="link" id="quit">✕ Finish</button>
      <span class="small muted">Speaking ${i + 1} of ${items.length}</span>
    </header>
    <main class="card-wrap">
      <article class="card speak">
        <div class="tags"><span class="tag">Listen and repeat</span></div>
        <p class="prompt" lang="${esc(lang.code)}">${esc(it.es)}</p>
        <p class="answer small">${esc(it.en)}</p>
        <div class="row center">
          <button class="secondary" data-say="${esc(it.es)}">🔊 Listen</button>
          <button class="secondary" data-slow="${esc(it.es)}">🐢 Slowly</button>
        </div>
        <p class="hint">Listen, then say it out loud two or three times, matching the rhythm. ${it.note ? esc(it.note) : ""}</p>
      </article>
      <button class="primary big" id="next">I said it</button>
    </main>`);
  setTimeout(() => speakEs(it.es), 200);
  document.getElementById("quit").onclick = () => doneView();
  document.getElementById("next").onclick = () => {
    session.repeat.i += 1;
    repeatView();
  };
}

function doneView() {
  const s = session;
  const counted = s && (s.graded > 0 || (s.repeat && s.repeat.i > 0));
  if (counted) {
    progress.streak = srs.recordSessionDay(progress.streak, today());
    save();
  }
  const c = counts();
  const mins = s ? Math.max(1, Math.round((Date.now() - s.started) / 60000)) : 0;
  render(`${header(true)}
  <main class="done">
    <h1>${counted ? "¡Muy bien!" : "Session ended"}</h1>
    ${
      counted
        ? `<p class="big-streak"><span class="num">${srs.currentStreak(progress.streak, today())}</span> day streak</p>
           <ul class="summary">
             <li>${plural(s.graded, "card")} reviewed${s.learned ? `, ${s.learned} new` : ""}</li>
             ${s.repeat ? `<li>${plural(s.repeat.i, "phrase")} spoken aloud</li>` : ""}
             <li>About ${mins} minute${mins === 1 ? "" : "s"}</li>
           </ul>`
        : `<p class="muted">Nothing was practiced, so the streak is unchanged.</p>`
    }
    <p class="muted">${c.due ? `${plural(c.due, "card")} still due today.` : "No more cards due today."}</p>
    <button class="primary big" data-go="home">Back home</button>
  </main>`);
  session = null;
}

// ---------- events ----------

$app.addEventListener("click", (e) => {
  const t = e.target.closest("button, [data-go]");
  if (!t) return;
  if (t.dataset.go === "home") homeView();
  else if (t.dataset.go === "packs") packsView();
  else if (t.dataset.go === "settings") settingsView();
  else if (t.dataset.start) startSession(t.dataset.start);
  else if (t.dataset.say) speakEs(t.dataset.say);
  else if (t.dataset.slow) speakEs(t.dataset.slow, true);
});

document.addEventListener("keydown", (e) => {
  if (!session || e.target.matches("input, select, textarea")) return;
  if (session.repeat) {
    if (e.key === " " || e.key === "Enter") document.getElementById("next")?.click();
    return;
  }
  if (!session.revealed && (e.key === " " || e.key === "Enter")) {
    e.preventDefault();
    document.getElementById("reveal")?.click();
  } else if (session.revealed && ["1", "2", "3", "4"].includes(e.key)) {
    grade(Number(e.key) - 1);
  }
});

// ---------- boot ----------

async function boot() {
  try {
    const { languages } = await (await fetch("data/languages.json")).json();
    lang = languages[0];
    const loaded = await Promise.all(lang.packs.map((p) => fetch(`data/${p.file}`).then((r) => r.json())));
    lang.packs.forEach((meta, i) => {
      packs[meta.id] = { ...meta, items: loaded[i].items, byId: new Map(loaded[i].items.map((it) => [it.id, it])) };
    });
    progress = load();
    homeView();
  } catch (err) {
    $app.innerHTML = `<main><h1>Could not load</h1><p>${esc(err.message)}</p><button class="primary" onclick="location.reload()">Try again</button></main>`;
  }
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}

boot();
