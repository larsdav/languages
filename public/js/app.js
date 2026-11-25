import * as srs from "./srs.js";
import { clozeWord } from "./cloze.js";
import { compareSpeech, verdict } from "./compare.js";
import { mergeProgress } from "./merge.js";
import { canRecord, startRecording, transcribe } from "./recorder.js";
import { speak, speakDialogue, stopSpeaking, spanishVoices, speechSupported } from "./speech.js";
import { whoAmI, pushProgress, sendChat, sendTestReminder } from "./sync.js";
import * as extras from "./extras.js";
import * as forms from "./forms.js";
import { parseRoute, routeHash } from "./route.js";

const APP_NAME = "Spanish Practice"; // working name until one is chosen
const STORE_KEY = "lp:v1";
const SHORT_DAY = { phases: ["cards", "speak"], maxCards: 20, maxMinutes: 5, maxNew: 3, repeats: 2 };
const FULL_DAY = { phases: ["cards", "speak", "listen", "talk"], maxCards: 250, maxMinutes: 8, repeats: 4 };

const $app = document.getElementById("app");
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ---------- state ----------

let lang = null; // language metadata
let packs = {}; // id -> { ...meta, items, byId }
let passages = []; // listening dialogues
let scenarios = []; // conversation scenarios
let lessons = []; // grammar lessons
let progress = null;
let session = null;
// Sign-in and sync. status: checking | on | signin | offline | error
const account = { status: "checking", email: null, lastSync: null };

function defaultProgress() {
  return {
    version: 2,
    cards: {},
    streak: { count: 0, lastDay: null, best: 0 },
    daily: { day: null, newCount: 0, reviewed: 0 },
    history: {},
    flags: {},
    listening: {},
    talks: {},
    grammar: {},
    custom: {},
    minutes: {},
    settings: {
      newPerDay: 12,
      autoPlay: true,
      rate: 0.9,
      voiceURI: null,
      voiceSource: "natural",
      naturalVoice: "aquila",
      naturalVoiceB: "javier",
      reminders: true,
      reminderHour: 19,
      trip: null,
      enabledPacks: {},
      t: 0,
    },
  };
}

function normalizeProgress(p) {
  const d = defaultProgress();
  return { ...d, ...p, settings: { ...d.settings, ...p.settings }, listening: p.listening || {}, talks: p.talks || {}, grammar: p.grammar || {}, custom: p.custom || {}, minutes: p.minutes || {}, flags: p.flags || {} };
}

function load() {
  try {
    const raw = localStorage.getItem(`${STORE_KEY}:${lang.code}`);
    if (raw) return normalizeProgress(JSON.parse(raw));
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
  scheduleSync();
}

function touchSettings() {
  progress.settings.t = Date.now();
  save();
}

// ---------- sync ----------

let syncTimer = null;
let syncing = null;

function scheduleSync(delay = 4000) {
  if (account.status !== "on") return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, delay);
}

async function syncNow() {
  if (account.status !== "on" && account.status !== "offline") return;
  if (syncing) return syncing;
  clearTimeout(syncTimer);
  syncing = (async () => {
    const res = await pushProgress(lang.code, progress);
    if (res.progress) {
      // Merge again locally in case something changed during the request.
      progress = normalizeProgress(mergeProgress(progress, res.progress));
      try {
        localStorage.setItem(`${STORE_KEY}:${lang.code}`, JSON.stringify(progress));
      } catch {}
      account.status = "on";
      account.lastSync = Date.now();
    } else {
      account.status = res.error === "signin" ? "signin" : res.error === "offline" ? "offline" : "error";
    }
    syncing = null;
  })();
  return syncing;
}

async function connect() {
  const me = await whoAmI();
  if (me.email) {
    account.email = me.email;
    account.status = "on";
    await syncNow();
  } else {
    account.status = me.error === "signin" ? "signin" : me.error === "offline" ? "offline" : "error";
  }
  if (!session && document.querySelector(".home")) homeView();
}

function syncLine() {
  switch (account.status) {
    case "on":
      return `Synced${account.lastSync ? ` ${new Date(account.lastSync).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""} as ${esc(account.email)}`;
    case "checking":
      return "Checking sign-in…";
    case "offline":
      return "Offline. Progress will sync when you're back online.";
    case "signin":
      return "Not signed in, so progress stays on this device and speech checking is off.";
    default:
      return "Sync is unavailable right now. Progress is saved on this device.";
  }
}

const sttAvailable = () => canRecord() && account.status === "on";

// ---------- helpers ----------

const today = () => srs.dayNumber();

function daily() {
  const t = today();
  if (progress.daily.day !== t) progress.daily = { day: t, newCount: 0, reviewed: 0 };
  return progress.daily;
}

// The learner's own cards come first, then the packs they switched on.
function enabledPacks() {
  const mine = extras.minePack(progress.custom);
  return [
    ...(mine.items.length ? [mine] : []),
    ...lang.packs.filter((p) => progress.settings.enabledPacks[p.id] ?? p.defaultEnabled).map((p) => packs[p.id]),
  ];
}

function packById(id) {
  return id === extras.MINE ? extras.minePack(progress.custom) : packs[id];
}

function itemFor(key) {
  const [packId, rest] = key.split("/");
  const [itemId, dir] = rest.split(":");
  const pack = packById(packId);
  return { pack, item: pack?.byId.get(itemId), dir };
}

// Due cards plus the new cards on offer, with trip mode applied.
function collectCards() {
  const c = srs.collect(enabledPacks(), progress.cards, today());
  const fresh = extras.applyTrip(c.fresh, progress.settings.trip, today());
  return { due: c.due, fresh: extras.focusNew(fresh, (id) => packs[id]?.kind === "words") };
}

// The learner's place on the ladder. Someone with progress from before
// levels existed is placed by how many cards they know.
function level() {
  const s = progress.settings;
  if (!extras.LEVELS.some((l) => l.n === s.level)) s.level = extras.placement(progress.cards);
  return extras.levelInfo(progress.cards, s.level);
}

function setLevel(n) {
  progress.settings.level = n;
  touchSettings();
  scheduleSync();
}

// New cards still allowed today. The first levels get a smaller daily load.
function newLeftToday() {
  const cap = level().newPerDay;
  const perDay = cap ? Math.min(progress.settings.newPerDay, cap) : progress.settings.newPerDay;
  return Math.max(0, perDay - daily().newCount);
}

const levelLabel = (l) => `Level ${l.n} · ${l.name}`;

function levelNote() {
  const l = level();
  const where = l.next ? `${l.known} of ${l.next.from} cards known well` : `${l.known} cards known well`;
  return `<button class="next-lesson level-line" data-go="levels"><span class="small muted">${l.canCheck ? "You're ready to move up" : where}</span><strong>${levelLabel(l)}</strong>${l.canCheck ? `<span class="small">Take the two-minute check for ${levelLabel(l.next)} →</span>` : ""}</button>`;
}

function counts() {
  const { due, fresh } = collectCards();
  const newLeft = newLeftToday();
  return { due: due.length, newToday: Math.min(newLeft, fresh.length) };
}

const activeFlags = () => Object.entries(progress.flags).filter(([, f]) => !f.deleted);
const langs = () => [lang.speechLang, ...lang.speechFallbacks];

// The natural (server) voice needs sign-in; otherwise use the device's voice.
function natural() {
  const s = progress.settings;
  return s.voiceSource === "natural" && account.status === "on" ? { voice: s.naturalVoice, voiceB: s.naturalVoiceB } : null;
}

function speakEs(text, slow = false) {
  const rate = progress.settings.rate * (slow ? 0.7 : 1);
  return speak(text, { langs: langs(), voiceURI: progress.settings.voiceURI, rate, natural: natural() });
}

function audioButtons(es) {
  return `<div class="row center"><button class="icon" data-say="${esc(es)}" aria-label="Play Spanish">🔊</button><button class="icon" data-slow="${esc(es)}" aria-label="Play slowly">🐢</button></div>`;
}

// ---------- speech check (shared by reverse cards and the speaking round) ----------

let recording = null;

function micBlock(id) {
  if (!canRecord()) return "";
  if (account.status !== "on") {
    return `<p class="small muted center">Speech checking turns on once sign-in is set up.</p>`;
  }
  return `<div class="mic" id="${id}">
    <button class="mic-btn" data-mic="${id}"><span aria-hidden="true">🎤</span> Say it</button>
    <div class="heard" aria-live="polite"></div>
  </div>`;
}

function resetRecording() {
  if (recording) recording.stop().catch(() => {});
  recording = null;
}

async function toggleMic(id, target, onScore) {
  const box = document.getElementById(id);
  if (!box) return;
  const btn = box.querySelector(".mic-btn");
  const out = box.querySelector(".heard");
  if (recording) {
    const rec = recording;
    recording = null;
    btn.disabled = true;
    btn.classList.remove("live");
    btn.innerHTML = "Checking…";
    const blob = await rec.stop();
    const res = blob.size ? await transcribe(blob, lang.speechLang) : { text: "" };
    if (!document.body.contains(btn)) return;
    btn.disabled = false;
    btn.innerHTML = `<span aria-hidden="true">🎤</span> Try again`;
    if (res.error) {
      out.innerHTML = `<p class="small warn">${
        res.error === "signin"
          ? "Your sign-in expired. Reload the page to sign in again."
          : res.error === "limit"
            ? "Today's speech-checking limit is reached. It resets tomorrow."
            : "Couldn't check that recording. Try again."
      }</p>`;
      if (res.error === "signin") account.status = "signin";
      return;
    }
    const { words, score } = compareSpeech(target, res.text || "");
    const v = verdict(score);
    out.innerHTML = `<p class="heard-text">Heard: <em lang="${esc(lang.code)}">${esc(res.text || "(nothing)")}</em></p>
      <p class="match" lang="${esc(lang.code)}">${words.map((w) => `<span class="${w.ok ? "hit" : "miss"}">${esc(w.word)}</span>`).join(" ")}</p>
      <p class="verdict ${v.tone}">${esc(v.label)}</p>`;
    if (session?.speakScores) session.speakScores.push(score);
    onScore?.(score);
    return;
  }
  stopSpeaking();
  try {
    btn.classList.add("live");
    btn.innerHTML = `<span aria-hidden="true">⏹</span> Stop`;
    out.innerHTML = `<p class="small muted">Listening… tap Stop when you're done.</p>`;
    recording = await startRecording({ maxMs: 10000, onAutoStop: () => toggleMic(id, target, onScore) });
  } catch {
    recording = null;
    btn.classList.remove("live");
    btn.innerHTML = `<span aria-hidden="true">🎤</span> Say it`;
    out.innerHTML = `<p class="small warn">The microphone is blocked. Allow it in your browser settings to use speech checking.</p>`;
  }
}

function logMinutes(mins) {
  const d = today();
  // Capped so a session left open by accident doesn't inflate the total.
  progress.minutes[d] = (progress.minutes[d] || 0) + Math.min(mins, 60);
}

const NATURAL_VOICES = ["aquila", "selena", "estrella", "javier", "sirio", "nestor", "carina", "celeste", "alvaro", "diana"];

// ---------- views ----------

// A plain screen calls showing() just before render(); render() then writes it to the address (replace, not push) and
// anything that did not (Home, practice sessions) clears it, so a refresh keeps only the plain screens.
let nextRoute = "";
function showing(screen, id) { nextRoute = routeHash(screen, id); }
function render(html) {
  try {
    if (location.hash !== nextRoute) history.replaceState(null, "", location.pathname + location.search + nextRoute);
  } catch {}
  nextRoute = "";
  stopSpeaking();
  resetRecording();
  $app.innerHTML = html;
  window.scrollTo(0, 0);
}

function header(back = false) {
  return `<header class="top">
    ${back ? `<button class="link" data-go="home" aria-label="Back to the Spanish start screen">← Spanish</button>` : `<span class="brand">${esc(APP_NAME)}</span>`}
    <span class="lang">${esc(lang.name)}</span>
  </header>`;
}

function homeView() {
  const c = counts();
  const streak = srs.currentStreak(progress.streak, today());
  const doneToday = progress.streak.lastDay === today();
  const onGrace = srs.streakOnGrace(progress.streak, today());
  const seen = Object.keys(progress.cards).length;
  render(`${header()}
  <main class="home">
    <section class="stats" aria-label="Today">
      <div class="stat"><span class="num">${streak}</span><span class="label">day streak${doneToday ? " ✓" : ""}</span></div>
      <div class="stat"><span class="num">${c.due}</span><span class="label">cards due today</span></div>
      <div class="stat"><span class="num">${c.newToday}</span><span class="label">new cards today</span></div>
    </section>
    ${doneToday ? `<p class="note good">Today's practice is done. Extra sessions still help.</p>` : ""}
    ${onGrace ? `<p class="note" id="graceNote">You missed yesterday, so this is your grace day: practice today and your ${plural(streak, "day")} streak carries on. (One missed day a week is forgiven.)</p>` : ""}
    ${tripNote()}
    <div class="actions">
      <button class="primary big" data-start="full">Start session<small>Flashcards, speaking, listening and a conversation · 20 to 30 minutes</small></button>
      <button class="secondary big" data-start="short">Short day<small>Flashcards and two phrases aloud · about 8 minutes</small></button>
    </div>
    <nav class="menu">
      <button class="link" data-go="talks">Conversation</button>
      <button class="link" data-go="grammar">Grammar</button>
      <button class="link" data-start="listen">Listening</button>
      <button class="link" data-go="phrasebook">Phrasebook</button>
      <button class="link" data-go="progress">Progress</button>
      <button class="link" data-go="packs">Word packs</button>
      <button class="link" data-go="settings">Settings</button>
    </nav>
    ${levelNote()}
    ${nextLessonNote()}
    <p class="muted small">${plural(seen, "card")} studied · best streak ${plural(progress.streak.best || 0, "day")}</p>
    <p class="muted small sync ${account.status}">${syncLine()}</p>
    ${speechSupported() ? "" : `<p class="note warn">This browser cannot speak. Try Safari or Chrome to hear the audio.</p>`}
  </main>`);
}

function mineSection() {
  const mine = extras.minePack(progress.custom);
  return `<h2>My mistakes (${mine.items.length})</h2>
    ${
      mine.items.length
        ? `<p class="small muted">Corrections from your conversations. They're always on and come first among new cards.</p>
           <ul class="flags">${mine.items.map((i) => `<li><strong lang="${esc(lang.code)}">${esc(i.es)}</strong> — ${esc(i.en)} <button class="link" data-unmine="${esc(i.id)}">Remove</button></li>`).join("")}</ul>`
        : `<p class="small muted">When a conversation corrects you, the better sentence lands here as a card.</p>`
    }`;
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
  showing("packs");
  render(`${header(true)}
  <main>
    <h1>Word packs</h1>
    <p class="muted">New phrases come from one pack at a time, in this order, mixed with core words. Conversations and listening wait until you've studied the phrases they use. Phrases you know well also come back as fill-in-the-blank cards.</p>
    <ul class="packs">${rows}</ul>
    ${mineSection()}
  </main>`);
  $app.querySelectorAll("[data-unmine]").forEach((b) =>
    b.addEventListener("click", () => {
      progress.custom = { ...progress.custom, [b.dataset.unmine]: { ...progress.custom[b.dataset.unmine], deleted: true, t: Date.now() } };
      save();
      packsView();
    }),
  );
  $app.querySelectorAll("[data-pack]").forEach((el) =>
    el.addEventListener("change", () => {
      progress.settings.enabledPacks[el.dataset.pack] = el.checked;
      touchSettings();
    }),
  );
}

async function settingsView() {
  const s = progress.settings;
  const flagged = activeFlags();
  showing("settings");
  render(`${header(true)}
  <main class="settings">
    <h1>Settings</h1>
    <label class="field">Level
      <select id="level">${extras.LEVELS.map((l) => `<option value="${l.n}" ${level().n === l.n ? "selected" : ""}>${levelLabel(l)}</option>`).join("")}</select>
    </label>
    <p class="small muted">You move up by passing a short check once you know enough cards. Change it here if it feels too easy or too hard. <button class="link small" data-go="levels">What each level adds</button></p>
    <label class="field">New cards per day
      <select id="newPerDay">${[5, 8, 12, 15, 20, 30].map((n) => `<option ${n === s.newPerDay ? "selected" : ""}>${n}</option>`).join("")}</select>
    </label>
    <h2>Voice</h2>
    <label class="field">Audio
      <select id="voiceSource">
        <option value="natural" ${s.voiceSource === "natural" ? "selected" : ""}>Natural voice (Cloudflare)</option>
        <option value="device" ${s.voiceSource === "device" ? "selected" : ""}>This device's voice</option>
      </select>
    </label>
    ${
      s.voiceSource === "natural"
        ? `<label class="field">Main voice <select id="naturalVoice">${NATURAL_VOICES.map((v) => `<option ${v === s.naturalVoice ? "selected" : ""}>${v}</option>`).join("")}</select></label>
           <label class="field">Second voice (dialogues) <select id="naturalVoiceB">${NATURAL_VOICES.map((v) => `<option ${v === s.naturalVoiceB ? "selected" : ""}>${v}</option>`).join("")}</select></label>
           <p class="small muted">Voices differ in accent. Try a few with Test voice and keep the one that sounds most like the Spanish you want to hear. ${account.status === "on" ? "" : "The natural voice needs sign-in; until then the device voice plays."}</p>`
        : `<label class="field">Device voice <select id="voice"><option value="">Best available</option></select></label>`
    }
    <label class="field">Speed <input id="rate" type="range" min="0.5" max="1.2" step="0.05" value="${s.rate}"><span id="rateVal">${s.rate}</span></label>
    <button class="secondary" id="testVoice">Test voice</button>
    <label class="toggle"><input type="checkbox" id="autoPlay" ${s.autoPlay ? "checked" : ""}><span>Play Spanish audio automatically</span></label>

    <h2>Trip</h2>
    <p class="small muted">Set a trip and, for the 90 days before it, new cards come from the packs for that place first.</p>
    <label class="field">Going to
      <select id="tripPlace">
        <option value="">No trip planned</option>
        <option value="mexico" ${s.trip?.place === "mexico" ? "selected" : ""}>Mexico</option>
        <option value="florida" ${s.trip?.place === "florida" ? "selected" : ""}>Florida</option>
      </select>
    </label>
    <label class="field">Date <input type="date" id="tripDate" value="${esc(s.trip?.date || "")}"></label>
    <span id="tripDateSlot"></span>

    <h2>Daily reminder</h2>
    <label class="toggle"><input type="checkbox" id="reminders" ${s.reminders !== false ? "checked" : ""}><span>Email me if I haven't practiced</span></label>
    <label class="field">Send it at
      <select id="reminderHour">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${(Number.isInteger(s.reminderHour) ? s.reminderHour : 19) === h ? "selected" : ""}>${((h + 11) % 12) + 1}:00 ${h < 12 ? "AM" : "PM"}</option>`).join("")}</select>
    </label>
    <p class="small muted">Central time. Nothing is sent on a day you've already practiced.</p>
    ${account.status === "on" ? `<button class="secondary" id="testReminder">Send a test email</button><p class="small muted" id="reminderStatus" role="status"></p>` : ""}

    <h2>Sync between devices</h2>
    <p class="small sync ${account.status}">${syncLine()}</p>
    ${account.status === "on" ? `<button class="secondary" id="syncNow">Sync now</button>` : ""}

    <h2>Flagged phrases (${flagged.length})</h2>
    ${
      flagged.length
        ? `<ul class="flags">${flagged.map(([k, f]) => `<li><strong>${esc(f.es)}</strong> — ${esc(f.en)} <button class="link" data-unflag="${esc(k)}">Remove</button></li>`).join("")}</ul>
           <button class="secondary" id="copyFlags">Copy list</button>`
        : `<p class="muted">Tap “Flag” on any card you doubt and it will be listed here for checking.</p>`
    }

    <h2>Backup</h2>
    <p class="muted small">Download your progress as a file, or load one.</p>
    <div class="row">
      <button class="secondary" id="export">Download progress</button>
      <label class="secondary filebtn">Load progress<input type="file" id="import" accept="application/json"></label>
    </div>
    <span id="importSlot"></span>
    <button class="danger" id="reset">Reset progress on this device</button>
  </main>`);

  const bind = (id, ev, fn) => document.getElementById(id)?.addEventListener(ev, fn);
  bind("voiceSource", "change", (e) => {
    s.voiceSource = e.target.value;
    touchSettings();
    settingsView();
  });
  bind("naturalVoice", "change", (e) => ((s.naturalVoice = e.target.value), touchSettings(), speakEs("Hola, ¿cómo está? Bienvenido.")));
  bind("naturalVoiceB", "change", (e) => {
    s.naturalVoiceB = e.target.value;
    touchSettings();
    speak("Hola, ¿cómo está? Bienvenido.", { langs: langs(), rate: s.rate, natural: natural() && { voice: s.naturalVoiceB } });
  });
  const tripDate = document.getElementById("tripDate");
  const saveTrip = (e) => {
    const place = document.getElementById("tripPlace").value;
    const date = tripDate.value;
    const problem = forms.validateTrip({ place, date }, today());
    if (problem) {
      // Nothing is saved until the trip makes sense.
      forms.showError(tripDate, problem, { after: document.getElementById("tripDateSlot") });
      if (e?.target === tripDate) tripDate.focus();
      return;
    }
    forms.clearError(tripDate);
    s.trip = place ? { place, date: date || null } : null;
    touchSettings();
  };
  bind("tripPlace", "change", saveTrip);
  bind("tripDate", "change", saveTrip);
  bind("tripDate", "input", () => forms.clearError(tripDate));
  bind("reminders", "change", (e) => ((s.reminders = e.target.checked), touchSettings()));
  bind("reminderHour", "change", (e) => ((s.reminderHour = Number(e.target.value)), touchSettings()));
  bind("testReminder", "click", async (e) => {
    e.target.disabled = true;
    const out = document.getElementById("reminderStatus");
    out.className = "small muted";
    out.textContent = "Sending…";
    const r = await sendTestReminder();
    if (r.sent) out.textContent = `Sent to ${r.to}. Check your inbox (and spam).`;
    else {
      out.className = "small field-error";
      out.textContent = forms.explainFailure({ status: r.status, error: r.code, offline: r.error === "offline" });
      if (r.detail) {
        const d = document.createElement("span");
        d.className = "muted";
        d.textContent = ` (${r.detail})`;
        out.append(d);
      }
    }
    e.target.disabled = false;
  });
  bind("newPerDay", "change", (e) => ((s.newPerDay = Number(e.target.value)), touchSettings()));
  bind("level", "change", (e) => setLevel(Number(e.target.value)));
  bind("voice", "change", (e) => ((s.voiceURI = e.target.value || null), touchSettings()));
  bind("rate", "input", (e) => {
    s.rate = Number(e.target.value);
    document.getElementById("rateVal").textContent = s.rate.toFixed(2);
    touchSettings();
  });
  bind("testVoice", "click", () => speakEs("Hola, ¿cómo estás? Vamos a practicar español."));
  bind("autoPlay", "change", (e) => ((s.autoPlay = e.target.checked), touchSettings()));
  bind("syncNow", "click", async (e) => {
    e.target.textContent = "Syncing…";
    await syncNow();
    settingsView();
  });
  $app.querySelectorAll("[data-unflag]").forEach((b) =>
    b.addEventListener("click", () => {
      progress.flags[b.dataset.unflag] = { ...progress.flags[b.dataset.unflag], deleted: true, t: Date.now() };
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
  const importInput = document.getElementById("import");
  bind("import", "click", () => forms.clearError(importInput));
  bind("import", "change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const text = await file.text();
    e.target.value = "";
    const problem = forms.validateProgressText(text, lang.code, lang.name);
    if (problem) {
      forms.showError(importInput, problem, { after: document.getElementById("importSlot") });
      return forms.focusFirst($app);
    }
    forms.clearError(importInput);
    if (!confirm("Combine the file with the progress here? Newer reviews win for each card.")) return;
    progress = normalizeProgress(mergeProgress(progress, normalizeProgress(JSON.parse(text).progress)));
    save();
    homeView();
  });
  bind("reset", "click", () => {
    const synced = account.status === "on";
    if (
      confirm(
        synced
          ? "Clear progress on this device? Your synced copy stays on the server and comes back at the next sync."
          : "Delete all progress, streak and flags in this browser? This cannot be undone.",
      )
    ) {
      progress = defaultProgress();
      try {
        localStorage.removeItem(`${STORE_KEY}:${lang.code}`);
      } catch {}
      homeView();
    }
  });

  // Loaded last: some browsers take a moment to list their voices, and the
  // buttons above must work in the meantime.
  const voiceSel = document.getElementById("voice");
  if (voiceSel) {
    const voices = await spanishVoices(langs());
    if (!document.body.contains(voiceSel)) return;
    voiceSel.insertAdjacentHTML(
      "beforeend",
      voices.map((v) => `<option value="${esc(v.voiceURI)}" ${v.voiceURI === s.voiceURI ? "selected" : ""}>${esc(v.name)} (${esc(v.lang)})</option>`).join(""),
    );
    if (!voices.length) voiceSel.insertAdjacentHTML("afterend", `<span class="small warn">No Spanish voice found on this device.</span>`);
  }
}

// ---------- session ----------

function startSession(mode) {
  if (mode === "listen") {
    session = { mode, cfg: { phases: ["listen"] }, phase: 0, started: Date.now(), graded: 0, learned: 0, speakScores: [] };
    return nextPhase(true);
  }
  if (mode.startsWith("talk:")) {
    const sc = scenarios.find((x) => x.id === mode.slice(5));
    if (!sc) return homeView();
    session = { mode: "talk", cfg: { phases: ["talk"] }, phase: 0, started: Date.now(), graded: 0, learned: 0, speakScores: [], talkScenario: sc };
    return nextPhase(true);
  }
  const cfg = mode === "short" ? SHORT_DAY : FULL_DAY;
  const t = today();
  const { due, fresh } = collectCards();
  const newLeft = newLeftToday();
  const newLimit = mode === "short" ? Math.min(SHORT_DAY.maxNew, newLeft) : newLeft;
  const reviews = due.slice(0, Math.max(0, cfg.maxCards - newLimit));
  const fresh_ = srs.pickNew(fresh, Math.min(newLimit, cfg.maxCards - reviews.length));
  // Spread new cards through the reviews.
  const queue = [...reviews];
  fresh_.forEach((k, i) => queue.splice(Math.min(queue.length, Math.round(((i + 1) * queue.length) / (fresh_.length + 1)) + i), 0, k));
  session = {
    mode,
    cfg,
    phase: 0,
    queue,
    newKeys: new Set(fresh_),
    taught: new Set(),
    started: Date.now(),
    cardsStarted: Date.now(),
    graded: 0,
    learned: 0,
    revealed: false,
    speakScores: [],
  };
  nextPhase(true);
}

function nextPhase(first = false) {
  if (!first) session.phase += 1;
  const phase = session.cfg.phases[session.phase];
  if (!phase) return doneView();
  if (phase === "cards") return cardView();
  if (phase === "speak") return speakView();
  if (phase === "listen") return listenView();
  if (phase === "talk") {
    // Conversations need the server; skip quietly when not signed in.
    // Only a scene whose phrases have come up in the cards; none yet, no conversation.
    session.talkScenario ??= pickScenario();
    if (!session.talkScenario) return nextPhase();
    // Choose-your-reply scenes run on the device; the rest need the server.
    if (isGuided(session.talkScenario)) return guidedView();
    if (account.status !== "on") return nextPhase();
    return talkView();
  }
}

function timeUp() {
  return Date.now() - session.cardsStarted > session.cfg.maxMinutes * 60000;
}

function cardFaces(item, dir) {
  if (dir === "f") return { front: esc(item.es), frontLang: lang.code, back: esc(item.en), backLang: "en" };
  if (dir === "r") return { front: esc(item.en), frontLang: "en", back: esc(item.es), backLang: lang.code };
  const c = clozeWord(item.es);
  return {
    front: `${esc(c.before)}<span class="blank" aria-label="blank">＿＿＿</span>${esc(c.after)}`,
    frontLang: lang.code,
    sub: esc(item.en),
    back: `${esc(c.before)}<mark>${esc(c.word)}</mark>${esc(c.after)}`,
    backLang: lang.code,
  };
}

function cardView() {
  if (!session.queue.length || (session.graded > 0 && timeUp() && !session.revealed)) return nextPhase();
  const key = session.queue[0];
  const { pack, item, dir } = itemFor(key);
  if (!item || (dir === "c" && !clozeWord(item.es))) {
    // The item was removed or changed; drop the orphaned card.
    session.queue.shift();
    return cardView();
  }
  const card = progress.cards[key] || srs.newCard();
  const isNew = !progress.cards[key];
  // Teach before testing: a brand-new phrase is shown with its meaning first
  // and comes back as a question a few cards later.
  if (isNew && dir === "f" && !session.taught.has(key)) return learnView(key, pack, item);
  // Starter level: recognise the meaning among three before recalling it unaided.
  if (dir === "f" && level().n === 1 && card.interval < srs.REVERSE_UNLOCK_DAYS) return choiceCardView(key, pack, item, isNew);
  const f = cardFaces(item, dir);
  const flagKey = `${pack.id}/${item.id}`;
  const flagged = progress.flags[flagKey] && !progress.flags[flagKey].deleted;
  const intervals = srs.previewIntervals(card, today());
  const labels = ["Again", "Hard", "Good", "Easy"];
  const r = session.revealed;
  const kindTag = dir === "r" ? "Say it in Spanish" : dir === "c" ? "Fill in the blank" : "";
  const spanishOnFront = dir === "f";

  render(`<header class="top">
      <button class="link" id="quit">✕ Finish</button>
      <span class="small muted">${session.queue.length} left${session.mode === "short" ? " · short day" : ""}</span>
    </header>
    <main class="card-wrap">
      <article class="card" aria-live="polite">
        <div class="tags">${isNew ? `<span class="tag new">New</span>` : ""}<span class="tag">${esc(pack.title)}</span>${kindTag ? `<span class="tag">${kindTag}</span>` : ""}</div>
        <p class="prompt" lang="${f.frontLang}">${f.front}</p>
        ${f.sub ? `<p class="answer small" lang="en">${f.sub}</p>` : ""}
        ${spanishOnFront ? audioButtons(item.es) : ""}
        ${!r && dir !== "f" ? micBlock("cardMic") : ""}
        ${
          r
            ? `<hr><p class="answer" lang="${f.backLang}">${f.back}</p>
               ${spanishOnFront ? "" : audioButtons(item.es)}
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

  if (progress.settings.autoPlay && (spanishOnFront ? !r : r)) setTimeout(() => speakEs(item.es), 150);

  document.getElementById("quit").onclick = () => doneView();
  document.getElementById("reveal")?.addEventListener("click", () => {
    session.revealed = true;
    cardView();
  });
  $app.querySelector("[data-mic]")?.addEventListener("click", () => toggleMic("cardMic", item.es));
  // (Reverse and fill-in cards are graded by the learner, so the score only informs.)
  document.getElementById("flag")?.addEventListener("click", () => {
    progress.flags[flagKey] = flagged
      ? { ...progress.flags[flagKey], deleted: true, t: Date.now() }
      : { es: item.es, en: item.en, at: new Date().toISOString().slice(0, 10), t: Date.now() };
    save();
    cardView();
  });
  $app.querySelectorAll("[data-grade]").forEach((b) => b.addEventListener("click", () => grade(Number(b.dataset.grade))));
}

function learnView(key, pack, item) {
  render(`<header class="top">
      <button class="link" id="quit">✕ Finish</button>
      <span class="small muted">${session.queue.length} left${session.mode === "short" ? " · short day" : ""}</span>
    </header>
    <main class="card-wrap">
      <article class="card learn">
        <div class="tags"><span class="tag new">New</span><span class="tag">${esc(pack.title)}</span></div>
        <p class="prompt" lang="${esc(lang.code)}">${esc(item.es)}</p>
        ${audioButtons(item.es)}
        <hr><p class="answer" lang="en">${esc(item.en)}</p>
        ${item.note ? `<p class="hint">${esc(item.note)}</p>` : ""}
      </article>
      <button class="primary big" id="gotIt">Got it</button>
      <p class="small muted center">Listen and say it aloud once. You'll be asked what it means in a moment.</p>
    </main>`);
  if (progress.settings.autoPlay) setTimeout(() => speakEs(item.es), 150);
  document.getElementById("quit").onclick = () => doneView();
  document.getElementById("gotIt").onclick = () => {
    session.taught.add(key);
    session.queue.shift();
    session.queue.splice(Math.min(3, session.queue.length), 0, key);
    cardView();
  };
}

function choiceCardView(key, pack, item, isNew) {
  if (session.mc?.key !== key) session.mc = { key, picked: null, ...extras.pickChoices(item, pack.items, "en", 3) };
  const M = session.mc;
  const answered = M.picked !== null;
  const right = M.picked === M.answer;
  render(`<header class="top">
      <button class="link" id="quit">✕ Finish</button>
      <span class="small muted">${session.queue.length} left${session.mode === "short" ? " · short day" : ""}</span>
    </header>
    <main class="card-wrap">
      <article class="card quiz">
        <div class="tags">${isNew ? `<span class="tag new">New</span>` : ""}<span class="tag">${esc(pack.title)}</span></div>
        <p class="prompt" lang="${esc(lang.code)}">${esc(item.es)}</p>
        ${audioButtons(item.es)}
        <div class="options">${M.options
          .map((o, k) => {
            const cls = answered ? (k === M.answer ? "right" : k === M.picked ? "wrong" : "") : "";
            return `<button class="option ${cls}" data-choice="${k}" ${k === M.answer ? "data-ok" : ""} ${answered ? "disabled" : ""}>${esc(o)}</button>`;
          })
          .join("")}</div>
        ${answered ? `<p class="verdict ${right ? "good" : "low"}">${right ? "¡Correcto!" : "Not quite. It will come back in a moment."}</p>${item.note ? `<p class="hint">${esc(item.note)}</p>` : ""}` : ""}
      </article>
      ${answered ? `<button class="primary big" id="nextCard">Next</button>` : `<p class="small muted center">What does it mean?</p>`}
    </main>`);
  if (progress.settings.autoPlay && !answered) setTimeout(() => speakEs(item.es), 150);
  document.getElementById("quit").onclick = () => doneView();
  $app.querySelectorAll("[data-choice]").forEach((b) =>
    b.addEventListener("click", () => {
      M.picked = Number(b.dataset.choice);
      choiceCardView(key, pack, item, isNew);
    }),
  );
  document.getElementById("nextCard")?.addEventListener("click", () => {
    session.mc = null;
    grade(right ? srs.GOOD : srs.AGAIN);
  });
}

function grade(g) {
  const key = session.queue.shift();
  const before = progress.cards[key];
  const after = { ...srs.schedule(before || srs.newCard(), g, today()), t: Date.now() };
  progress.cards[key] = after;
  const d = daily();
  if (!before) d.newCount += 1;
  d.reviewed += 1;
  progress.history[today()] = (progress.history[today()] || 0) + 1;
  session.graded += 1;
  if (g === srs.AGAIN) {
    session.queue.splice(Math.min(3, session.queue.length), 0, key);
  } else if (session.newKeys.has(key)) {
    session.learned += 1;
  }
  session.revealed = false;
  save();
  cardView();
}

// ---------- speaking round ----------

function speakPool(n) {
  const phrasePacks = enabledPacks().filter((p) => p.kind === "phrases");
  const started = [];
  const unstarted = [];
  for (const p of phrasePacks) {
    for (const it of p.items) (progress.cards[srs.cardKey(p.id, it.id, "f")] ? started : unstarted).push({ ...it, packId: p.id });
  }
  return [...started.sort(() => Math.random() - 0.5), ...unstarted].slice(0, n);
}

function speakView() {
  if (!session.speak) session.speak = { items: speakPool(session.cfg.repeats), i: 0 };
  const { items, i } = session.speak;
  if (i >= items.length) return nextPhase();
  const it = items[i];
  const stt = sttAvailable();
  render(`<header class="top">
      <button class="link" id="quit">✕ Finish</button>
      <span class="small muted">Speaking ${i + 1} of ${items.length}</span>
    </header>
    <main class="card-wrap">
      <article class="card speak">
        <div class="tags"><span class="tag">Speaking</span></div>
        <p class="prompt" lang="${esc(lang.code)}">${esc(it.es)}</p>
        <p class="answer small">${esc(it.en)}</p>
        <div class="row center">
          <button class="secondary" data-say="${esc(it.es)}">🔊 Listen</button>
          <button class="secondary" data-slow="${esc(it.es)}">🐢 Slowly</button>
        </div>
        ${micBlock("speakMic")}
        <p class="hint">${stt ? "Listen, then tap Say it and read the phrase aloud. Words the app heard turn green." : "Listen, then say it out loud two or three times, matching the rhythm."} ${it.note ? esc(it.note) : ""}</p>
      </article>
      <button class="primary big" id="next">${stt ? "Next" : "I said it"}</button>
    </main>`);
  setTimeout(() => speakEs(it.es), 200);
  $app.querySelector("[data-mic]")?.addEventListener("click", () =>
    toggleMic("speakMic", it.es, (score) => {
      // Missed words: review this phrase tomorrow rather than weeks from now.
      const key = srs.cardKey(it.packId, it.id, "f");
      if (score < 0.75 && progress.cards[key]) {
        progress.cards[key] = extras.bringForward(progress.cards[key], today());
        save();
      }
    }),
  );
  document.getElementById("quit").onclick = () => doneView();
  document.getElementById("next").onclick = () => {
    session.speak.i += 1;
    speakView();
  };
}

// ---------- listening round ----------

// A dialogue built on phrases already studied. Inside a session there may be
// none yet (the round is skipped); asked for from the menu, fall back to the
// least recently heard.
function pickPassage() {
  const heard = progress.listening;
  const lv = level().n;
  const ready = extras.pickReady(passages, heard, packs, progress.cards, lv);
  if (ready || session.mode !== "listen") return ready;
  // Nothing ready yet: the easiest, least recently heard.
  return [...passages].sort((a, b) => a.level - b.level || (heard[a.id]?.t || 0) - (heard[b.id]?.t || 0))[0];
}

// Dialogues play slowly at first and reach native speed at the top level.
function playPassage(p) {
  return speakDialogue(p.lines, { langs: langs(), voiceURI: progress.settings.voiceURI, rate: level().listenRate, natural: natural() });
}

function listenView() {
  if (!session.listen) {
    const p = pickPassage();
    if (!p) return nextPhase();
    session.listen = { p, stage: "listen", qi: 0, correct: 0, picked: null, plays: 0 };
  }
  const L = session.listen;
  const p = L.p;
  const top = `<header class="top">
      <button class="link" id="quit">✕ Finish</button>
      <span class="small muted">Listening</span>
    </header>`;

  if (L.stage === "listen") {
    const lv = level();
    render(`${top}
    <main class="card-wrap">
      <article class="card listen">
        <div class="tags"><span class="tag">Listening</span></div>
        <h2 class="listen-title">${esc(p.title)}</h2>
        <p class="hint">${esc(p.scene)}</p>
        <button class="primary play" id="play">▶ ${lv.listenRate >= 1 ? "Play at native speed" : lv.listenRate >= 0.9 ? "Play" : "Play slowly"}</button>
        <p class="small muted">${L.plays ? `Played ${plural(L.plays, "time")}. Play again as often as you like.` : lv.readAlong ? "Read along as you listen. The English comes after the questions." : "Listen without reading. The transcript comes after the questions."}</p>
        ${lv.readAlong ? `<ol class="lines">${p.lines.map((l) => `<li class="line ${l.who === "B" ? "b" : "a"}"><span class="who">${l.who === "A" ? "You" : "Them"}</span><div><p class="es" lang="${esc(lang.code)}">${esc(l.es)}</p></div></li>`).join("")}</ol>` : ""}
      </article>
      <button class="secondary big" id="toQuiz">${p.questions?.length ? "Answer the questions" : "Show the transcript"}</button>
    </main>`);
    document.getElementById("play").onclick = () => {
      L.plays += 1;
      const btn = document.getElementById("play");
      btn.textContent = "Playing…";
      playPassage(p).then(() => {
        if (session?.listen === L && L.stage === "listen") listenView();
      });
    };
    document.getElementById("toQuiz").onclick = () => {
      L.stage = p.questions?.length ? "quiz" : "transcript";
      listenView();
    };
  } else if (L.stage === "quiz") {
    const q = p.questions[L.qi];
    const answered = L.picked !== null;
    render(`${top}
    <main class="card-wrap">
      <article class="card quiz">
        <div class="tags"><span class="tag">Question ${L.qi + 1} of ${p.questions.length}</span></div>
        <p class="question">${esc(q.q)}</p>
        <div class="options">${q.options
          .map((o, k) => {
            const cls = answered ? (k === q.answer ? "right" : k === L.picked ? "wrong" : "") : "";
            return `<button class="option ${cls}" data-opt="${k}" ${answered ? "disabled" : ""}>${esc(o)}</button>`;
          })
          .join("")}</div>
        ${answered ? `<p class="verdict ${L.picked === q.answer ? "good" : "low"}">${L.picked === q.answer ? "¡Correcto!" : "Not quite."}</p>` : ""}
        <button class="link" id="replay">▶ Play the dialogue again</button>
      </article>
      ${answered ? `<button class="primary big" id="nextQ">${L.qi + 1 < p.questions.length ? "Next question" : "Show the transcript"}</button>` : ""}
    </main>`);
    $app.querySelectorAll("[data-opt]").forEach((b) =>
      b.addEventListener("click", () => {
        L.picked = Number(b.dataset.opt);
        if (L.picked === q.answer) L.correct += 1;
        listenView();
      }),
    );
    document.getElementById("replay").onclick = () => playPassage(p);
    document.getElementById("nextQ")?.addEventListener("click", () => {
      L.qi += 1;
      L.picked = null;
      if (L.qi >= p.questions.length) L.stage = "transcript";
      listenView();
    });
  } else {
    const prev = progress.listening[p.id] || { count: 0 };
    if (!L.recorded) {
      progress.listening[p.id] = { count: prev.count + 1, lastDay: today(), correct: L.correct, total: p.questions?.length || 0, t: Date.now() };
      L.recorded = true;
      save();
    }
    render(`${top}
    <main class="card-wrap">
      <article class="card transcript">
        <div class="tags"><span class="tag">Transcript</span>${p.questions?.length ? `<span class="tag">${L.correct} of ${p.questions.length} right</span>` : ""}</div>
        <h2 class="listen-title">${esc(p.title)}</h2>
        <ol class="lines">${p.lines
          .map(
            (l, k) => `<li class="line ${l.who === "B" ? "b" : "a"}">
              <span class="who">${l.who === "A" ? "You" : "Them"}</span>
              <div><p class="es" lang="${esc(lang.code)}">${esc(l.es)}</p><p class="en">${esc(l.en)}</p>${l.note ? `<p class="hint">${esc(l.note)}</p>` : ""}</div>
              <span class="line-audio"><button class="icon sm" data-line="${k}" aria-label="Play line">🔊</button><button class="icon sm" data-line-slow="${k}" aria-label="Play line slowly">🐢</button></span>
            </li>`,
          )
          .join("")}</ol>
        <button class="secondary" id="replayAll">▶ Play it all again</button>
      </article>
      <button class="primary big" id="doneListen">Done</button>
    </main>`);
    $app.querySelectorAll("[data-line]").forEach((b) => b.addEventListener("click", () => speakEs(p.lines[b.dataset.line].es)));
    $app.querySelectorAll("[data-line-slow]").forEach((b) => b.addEventListener("click", () => speakEs(p.lines[b.dataset.lineSlow].es, true)));
    document.getElementById("replayAll").onclick = () => playPassage(p);
    document.getElementById("doneListen").onclick = () => nextPhase();
  }
  document.getElementById("quit").onclick = () => doneView();
}

// ---------- trip, phrasebook, progress ----------

function tripNote() {
  const trip = progress.settings.trip;
  const left = extras.tripDaysLeft(trip, today());
  if (left === null || left < 0) return "";
  const place = trip.place === "florida" ? "Florida" : "Mexico";
  const when = left === 0 ? "today" : left === 1 ? "tomorrow" : `in ${left} days`;
  return `<p class="note trip">✈️ Trip to ${place} ${when}.${left <= 90 ? ` New cards focus on ${place} phrases.` : ""}</p>`;
}

function phrasebookView(query = "") {
  const all = [extras.minePack(progress.custom), ...lang.packs.map((m) => packs[m.id])];
  const results = extras.searchPhrases(all, query);
  const list = results
    .map(
      (r) => `<li><button class="icon sm" data-say="${esc(r.es)}" aria-label="Play">🔊</button>
        <span><span class="es" lang="${esc(lang.code)}">${esc(r.es)}</span><span class="en">${esc(r.en)}</span>${r.note ? `<span class="small muted">${esc(r.note)}</span>` : ""}</span>
        <span class="small muted pb-pack">${esc(r.pack)}</span></li>`,
    )
    .join("");
  const hadFocus = document.activeElement?.id === "pbSearch";
  showing("phrasebook");
  render(`${header(true)}
  <main>
    <h1>Phrasebook</h1>
    <input id="pbSearch" class="search" type="search" placeholder="Search in English or Spanish…" value="${esc(query)}" autocomplete="off">
    ${
      query.trim()
        ? results.length
          ? `<ul class="examples pb">${list}</ul>`
          : `<p class="muted">Nothing found for “${esc(query)}”.</p>`
        : `<p class="muted">Every phrase in the app, searchable offline. Try “bathroom”, “cuánto” or “allergic”.</p>`
    }
  </main>`);
  const input = document.getElementById("pbSearch");
  if (hadFocus || !query) {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
  let timer = null;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => phrasebookView(input.value), 150);
  });
}

function progressView() {
  const st = extras.practiceStats(progress.minutes, today());
  const max = Math.max(30, ...st.week.map((w) => w.minutes));
  const dayName = (d) => new Date(d * 86400000).toLocaleDateString([], { weekday: "short", timeZone: "UTC" });
  const cards = Object.values(progress.cards);
  const mature = cards.filter((c) => c.interval >= 21).length;
  const lessonsDone = lessons.filter((l) => progress.grammar[l.id]?.done).length;
  const talksDone = Object.values(progress.talks).filter((t) => t.completed).length;
  const fmtH = (h) => (h < 10 ? h.toFixed(1) : Math.round(h));
  showing("progress");
  render(`${header(true)}
  <main class="progress">
    <h1>Progress</h1>
    <section class="stats">
      <div class="stat"><span class="num">${fmtH(st.hours)}</span><span class="label">hours practiced</span></div>
      <div class="stat"><span class="num">${st.last7}</span><span class="label">minutes this week</span></div>
      <div class="stat"><span class="num">${srs.currentStreak(progress.streak, today())}</span><span class="label">day streak</span></div>
    </section>
    <h2>Last 7 days</h2>
    <div class="week" role="img" aria-label="Minutes practiced each of the last 7 days: ${st.week.map((w) => w.minutes).join(", ")}">
      ${st.week
        .map(
          (w) => `<div class="day"><div class="bar-v"><span style="height:${Math.round((w.minutes / max) * 100)}%"></span></div><span class="small">${w.minutes}</span><span class="small muted">${dayName(w.day)}</span></div>`,
        )
        .join("")}
    </div>
    <p class="small muted">Goal: 20 to 30 minutes a day. Time is counted when a session, lesson or conversation finishes.</p>
    <h2>Toward your milestones</h2>
    ${st.projections
      .map(
        (m) => `<div class="milestone">
          <p><strong>${esc(m.label)}</strong> <span class="small muted">${m.from} to ${m.to} hours</span></p>
          <div class="bar" role="progressbar" aria-valuenow="${Math.round(m.pct)}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(m.label)}"><span style="width:${m.pct}%"></span></div>
          <p class="small muted">${
            m.daysToStart === 0
              ? "Reached. ¡Felicidades!"
              : m.daysToStart === null
                ? "After a week of practice, this shows a projected date."
                : `At your last-30-day pace (${Math.round(st.pace30)} min a day), about ${m.daysToStart < 365 ? `${Math.round(m.daysToStart / 30)} months` : `${(m.daysToStart / 365).toFixed(1)} years`} to go.`
          }</p>
        </div>`,
      )
      .join("")}
    <h2>What you know</h2>
    <ul class="summary left">
      <li>${plural(cards.length, "card")} studied, ${mature} well known (reviewed 3+ weeks apart)</li>
      <li>${lessonsDone} of ${lessons.length} grammar lessons</li>
      <li>${talksDone} of ${scenarios.length} conversation goals completed</li>
      <li>${Object.keys(progress.listening).length} of ${passages.length} listening dialogues heard</li>
      <li>${plural(extras.minePack(progress.custom).items.length, "card")} from your own mistakes</li>
    </ul>
  </main>`);
}

// ---------- grammar ----------

function nextLessonNote() {
  const lv = level().n;
  const next = lessons.find((l) => l.level <= lv && !progress.grammar[l.id]?.done);
  if (!next) return "";
  return `<button class="next-lesson" data-lesson="${esc(next.id)}"><span class="small muted">Next grammar lesson · about 3 minutes</span><strong>${esc(next.title)}</strong></button>`;
}

function grammarView() {
  const lv = level().n;
  const row = (l) => {
    const g = progress.grammar[l.id];
    return `<li><button class="scenario" data-lesson="${esc(l.id)}">
        <strong>${lessons.indexOf(l) + 1}. ${esc(l.title)}${g?.done ? ` <span class="tag done-tag">✓ ${g.score}/${g.total}</span>` : ""}</strong>
        <span class="small muted">${esc(l.intro)}</span>
        ${l.level > lv ? `<span class="small muted">Opens at ${levelLabel(extras.LEVELS[l.level - 1])}.</span>` : ""}
      </button></li>`;
  };
  const open = lessons.filter((l) => l.level <= lv);
  const later = lessons.filter((l) => l.level > lv);
  const done = lessons.filter((l) => progress.grammar[l.id]?.done).length;
  showing("grammar");
  render(`${header(true)}
  <main>
    <h1>Grammar</h1>
    <p class="muted">Short lessons, each with a three-question check. ${done} of ${lessons.length} done.</p>
    <ul class="scenarios">${open.map(row).join("")}</ul>
    ${later.length ? `<h2>Coming up</h2><p class="small muted">These open as you move up a level. You can read one early.</p><ul class="scenarios">${later.map(row).join("")}</ul>` : ""}
  </main>`);
}

// ---------- levels ----------

function levelsView() {
  const l = level();
  const rows = extras.LEVELS.map((x) => {
    const here = x.n === l.n;
    return `<li class="rung ${here ? "here" : x.n < l.n ? "passed" : ""}">
      <strong>${levelLabel(x)}${here ? ` <span class="tag new">You are here</span>` : x.n < l.n ? ` <span class="tag done-tag">✓</span>` : ""}</strong>
      <span class="small muted">${x.from ? `Opens at ${x.from} cards known well, after a short check` : "Where everyone starts"}</span>
      <ul class="small">${x.news.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>
    </li>`;
  }).join("");
  showing("levels");
  render(`${header(true)}
  <main class="levels">
    <h1>Levels</h1>
    <p class="muted">Each level adds a little. A card is “known well” once it is four days between reviews; you know ${l.known} so far.</p>
    ${
      l.canCheck
        ? `<button class="primary big" data-go="check">Take the level-up check<small>${extras.CHECK_QUESTIONS} quick questions for ${levelLabel(l.next)} · about 2 minutes</small></button>`
        : l.next
          ? `<p class="note">${plural(l.toNext, "more card")} to know well before the check for ${levelLabel(l.next)}.</p>`
          : ""
    }
    <ol class="ladder">${rows}</ol>
    ${l.n > 1 ? `<button class="secondary" id="levelDown">Too hard? Go back to ${levelLabel(extras.LEVELS[l.n - 2])}</button>` : ""}
    <p class="small muted">You can also pick any level in Settings.</p>
  </main>`);
  document.getElementById("levelDown")?.addEventListener("click", () => {
    setLevel(l.n - 1);
    levelsView();
  });
}

let check = null;

function checkView(fresh = false) {
  const l = level();
  if (!l.next) return levelsView();
  if (fresh || !check) check = { qs: extras.checkQuestions(enabledPacks(), progress.cards, l.next.n), i: 0, correct: 0, picked: null };
  const C = check;
  const top = `<header class="top"><button class="link" data-go="levels">✕ Close</button><span class="small muted">Level-up check</span></header>`;
  if (C.i >= C.qs.length) {
    const passed = C.qs.length > 0 && C.correct >= Math.min(extras.CHECK_PASS, C.qs.length);
    check = null;
    if (passed) setLevel(l.next.n);
    return render(`${top}
    <main class="done">
      <h1>${passed ? `¡Felicidades! ${levelLabel(l.next)}` : "Not yet"}</h1>
      <p>${C.correct} of ${C.qs.length} right${passed ? "." : `; you need ${extras.CHECK_PASS}. A few more days of reviews and you'll have it. You can try again any time.`}</p>
      ${passed ? `<h2>New at this level</h2><ul class="summary">${l.next.news.map((n) => `<li>${esc(n)}</li>`).join("")}</ul><p class="small muted">If it feels like too much, you can step back down from the Levels page.</p>` : ""}
      <button class="primary big" data-go="home">Back to Spanish</button>
    </main>`);
  }
  const q = C.qs[C.i];
  const answered = C.picked !== null;
  render(`${top}
    <main class="card-wrap">
      <article class="card quiz">
        <div class="tags"><span class="tag">Question ${C.i + 1} of ${C.qs.length}</span></div>
        <p class="prompt" lang="${q.spanishPrompt ? esc(lang.code) : "en"}">${esc(q.prompt)}</p>
        <div class="options">${q.options
          .map((o, k) => {
            const cls = answered ? (k === q.answer ? "right" : k === C.picked ? "wrong" : "") : "";
            return `<button class="option ${cls}" data-choice="${k}" ${k === q.answer ? "data-ok" : ""} ${answered ? "disabled" : ""}>${esc(o)}</button>`;
          })
          .join("")}</div>
        ${answered ? `<p class="verdict ${C.picked === q.answer ? "good" : "low"}">${C.picked === q.answer ? "¡Correcto!" : "Not quite."}</p>` : ""}
      </article>
      ${answered ? `<button class="primary big" id="nextQ">${C.i + 1 < C.qs.length ? "Next question" : "See the result"}</button>` : `<p class="small muted center">${q.spanishPrompt ? "What does it mean?" : "How do you say it in Spanish?"}</p>`}
    </main>`);
  if (q.spanishPrompt && !answered && progress.settings.autoPlay) setTimeout(() => speakEs(q.es), 150);
  $app.querySelectorAll("[data-choice]").forEach((b) =>
    b.addEventListener("click", () => {
      C.picked = Number(b.dataset.choice);
      if (C.picked === q.answer) C.correct += 1;
      if (!q.spanishPrompt) speakEs(q.es);
      checkView();
    }),
  );
  document.getElementById("nextQ")?.addEventListener("click", () => {
    C.i += 1;
    C.picked = null;
    checkView();
  });
}

function exampleList(examples) {
  return `<ul class="examples">${examples
    .map(
      (ex) => `<li><button class="icon sm" data-say="${esc(ex.es)}" aria-label="Play">🔊</button>
        <span><span class="es" lang="${esc(lang.code)}">${esc(ex.es)}</span><span class="en">${esc(ex.en)}</span></span></li>`,
    )
    .join("")}</ul>`;
}

function tableHtml(t) {
  return `<div class="table-wrap"><table><thead><tr>${t.head.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${t.rows.map((r) => `<tr>${r.map((c, k) => (k === 0 ? `<th scope="row">${esc(c)}</th>` : `<td lang="${esc(lang.code)}">${esc(c)}</td>`)).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function lessonView(id, quiz = null) {
  const l = lessons.find((x) => x.id === id);
  if (!l) return grammarView();
  const idx = lessons.indexOf(l);
  if (!quiz) {
    showing("lesson", l.id);
    render(`${header(true)}
    <main class="lesson">
      <p class="small muted">Lesson ${idx + 1} of ${lessons.length}</p>
      <h1>${esc(l.title)}</h1>
      <p class="lead">${esc(l.intro)}</p>
      ${l.points
        .map(
          (p) => `<section class="point">
            ${p.text ? `<p>${esc(p.text)}</p>` : ""}
            ${p.table ? tableHtml(p.table) : ""}
            ${p.examples ? exampleList(p.examples) : ""}
          </section>`,
        )
        .join("")}
      ${l.quiz?.length ? `<button class="primary big" id="startQuiz">Check yourself · ${plural(l.quiz.length, "question")}</button>` : ""}
    </main>`);
    document.getElementById("startQuiz")?.addEventListener("click", () => lessonView(id, { i: 0, correct: 0, picked: null }));
    return;
  }
  if (quiz.i >= l.quiz.length) {
    const prev = progress.grammar[l.id];
    progress.grammar[l.id] = { done: true, score: Math.max(prev?.score || 0, quiz.correct), total: l.quiz.length, lastDay: today(), t: Date.now() };
    logMinutes(3);
    save();
    const next = lessons[idx + 1];
    render(`${header(true)}
    <main class="done">
      <h1>${quiz.correct === l.quiz.length ? "¡Perfecto!" : "Lesson done"}</h1>
      <p class="big-streak"><span class="num">${quiz.correct}/${l.quiz.length}</span> right</p>
      <p class="muted">${esc(l.title)}</p>
      <div class="actions">
        ${next ? `<button class="primary big" data-lesson="${esc(next.id)}">Next lesson<small>${esc(next.title)}</small></button>` : ""}
        <button class="secondary big" data-lesson="${esc(l.id)}">Review this lesson</button>
        <button class="link" data-go="grammar">All lessons</button>
      </div>
    </main>`);
    return;
  }
  const q = l.quiz[quiz.i];
  const answered = quiz.picked !== null;
  render(`${header(true)}
  <main class="card-wrap">
    <article class="card quiz">
      <div class="tags"><span class="tag">${esc(l.title)}</span><span class="tag">Question ${quiz.i + 1} of ${l.quiz.length}</span></div>
      <p class="question">${esc(q.q)}</p>
      <div class="options">${q.options
        .map((o, k) => {
          const cls = answered ? (k === q.answer ? "right" : k === quiz.picked ? "wrong" : "") : "";
          return `<button class="option ${cls}" data-opt="${k}" lang="${esc(lang.code)}" ${answered ? "disabled" : ""}>${esc(o)}</button>`;
        })
        .join("")}</div>
      ${answered ? `<p class="verdict ${quiz.picked === q.answer ? "good" : "low"}">${quiz.picked === q.answer ? "¡Correcto!" : "Not quite."}</p><p class="hint">${esc(q.explain || "")}</p>` : ""}
    </article>
    ${answered ? `<button class="primary big" id="nextQ">${quiz.i + 1 < l.quiz.length ? "Next question" : "See result"}</button>` : ""}
  </main>`);
  $app.querySelectorAll("[data-opt]").forEach((b) =>
    b.addEventListener("click", () => {
      const picked = Number(b.dataset.opt);
      lessonView(id, { ...quiz, picked, correct: quiz.correct + (picked === q.answer ? 1 : 0) });
    }),
  );
  document.getElementById("nextQ")?.addEventListener("click", () => lessonView(id, { i: quiz.i + 1, correct: quiz.correct, picked: null }));
}

// ---------- conversation ----------

function talksView() {
  const on = account.status === "on";
  const lv = level().n;
  const state = (sc) => extras.sceneReady(sc, lv, packs, progress.cards);
  const row = (sc) => {
    const t = progress.talks[sc.id];
    const r = state(sc);
    return `<li><button class="scenario" data-start="talk:${esc(sc.id)}" ${on || isGuided(sc) ? "" : "disabled"}>
        <strong>${esc(sc.title)}</strong>${t?.completed ? ` <span class="tag done-tag">✓ done</span>` : ""}
        <span class="small muted">${esc(sc.goal)}</span>
        ${r.ready ? (isGuided(sc) ? `<span class="small muted">Choose your replies.</span>` : "") : `<span class="small muted">${r.levelOk ? `Opens after ${plural(r.left, "more phrase")} from ${esc(r.title)}.` : `Opens at ${levelLabel(extras.LEVELS[r.level - 1])}.`}</span>`}
      </button></li>`;
  };
  const isReady = (sc) => state(sc).ready;
  const ready = scenarios.filter(isReady);
  const later = scenarios.filter((sc) => !isReady(sc));
  showing("talks");
  render(`${header(true)}
  <main>
    <h1>Conversation</h1>
    <p class="muted">Chat with a local in a travel scene. Type or say your answer in Spanish; you'll get a gentle correction on each message.</p>
    ${on ? "" : `<p class="note warn">Writing your own replies needs sign-in, which isn't set up yet. ${esc(syncLine())}</p>`}
    ${ready.length ? `<ul class="scenarios">${ready.map(row).join("")}</ul>` : `<p class="note">No scene is ready yet. A few more days of flashcards will open the first one.</p>`}
    ${later.length ? `<h2>Coming up</h2><p class="small muted">These are above your level or use phrases you haven't studied yet. Your sessions won't pick them until then, but you can try one early.</p><ul class="scenarios">${later.map(row).join("")}</ul>` : ""}
  </main>`);
}

function pickScenario() {
  return extras.pickReady(scenarios, progress.talks, packs, progress.cards, level().n);
}

// At the Starter level a scene with a script is played by choosing replies.
const isGuided = (sc) => level().n === 1 && sc.guided?.length > 0;

function guidedView() {
  if (!session.talk) {
    const sc = session.talkScenario;
    session.talk = { s: sc, guided: true, msgs: [{ role: "assistant", es: sc.opener.es, en: sc.opener.en }], step: 0, wrong: null, turns: 0, goal: false, speak: sc.opener.es };
  }
  const T = session.talk;
  const g = T.s.guided[T.step];
  const bubbles = T.msgs
    .map(
      (m) => `<li class="bubble ${m.role === "assistant" ? "them" : "me"}">
        <p class="es" lang="${esc(lang.code)}">${esc(m.es)}</p>
        <p class="en">${esc(m.en)}</p>
        ${m.role === "assistant" ? `<span class="bubble-tools"><button class="icon sm" data-say="${esc(m.es)}" aria-label="Play">🔊</button><button class="icon sm" data-slow="${esc(m.es)}" aria-label="Play slowly">🐢</button></span>` : ""}
      </li>`,
    )
    .join("");
  render(`<header class="top">
      <button class="link" id="quit">✕ Finish</button>
      <span class="small muted">Conversation</span>
    </header>
    <main class="talk">
      <section class="talk-head">
        <h2 class="listen-title">${esc(T.s.title)}</h2>
        <p class="small muted">${esc(T.s.scene)}</p>
        <p class="small"><strong>Goal:</strong> ${esc(T.s.goal)}</p>
      </section>
      <ol class="chat" aria-live="polite">${bubbles}</ol>
      ${
        g
          ? `<p class="small muted">Choose your reply:</p>
             <div class="options">${g.options.map((o, k) => `<button class="option ${T.wrong === k ? "wrong" : ""}" data-reply="${k}" ${k === g.answer ? "data-ok" : ""} lang="${esc(lang.code)}">${esc(o.es)}</button>`).join("")}</div>
             ${T.wrong !== null ? `<p class="verdict low">Not quite: that means “${esc(g.options[T.wrong].en)}”. Try another.</p>` : ""}`
          : `<p class="note good">🎉 Goal complete! Next time, try saying each reply aloud first.</p>`
      }
      <button class="secondary big" id="endTalk">${g ? "End conversation" : "Finish conversation"}</button>
    </main>`);
  $app.querySelector(".chat").lastElementChild?.scrollIntoView({ block: "nearest" });
  if (T.speak) {
    const say = T.speak;
    T.speak = null;
    setTimeout(() => speakEs(say), 200);
  }
  document.getElementById("quit").onclick = () => doneView();
  document.getElementById("endTalk").onclick = () => finishTalk();
  $app.querySelectorAll("[data-reply]").forEach((b) =>
    b.addEventListener("click", () => {
      const k = Number(b.dataset.reply);
      if (k !== g.answer) {
        T.wrong = k;
        return guidedView();
      }
      T.msgs.push({ role: "user", ...g.options[k] }, { role: "assistant", ...g.reply });
      T.wrong = null;
      T.turns += 1;
      T.step += 1;
      T.goal = T.step >= T.s.guided.length;
      T.speak = g.reply.es;
      guidedView();
    }),
  );
}

let talkRecording = null;

function talkView() {
  if (!session.talk) {
    const sc = session.talkScenario;
    // First time in a scene, the useful phrases start open.
    session.talk = { s: sc, msgs: [{ role: "assistant", es: sc.opener.es, en: sc.opener.en }], busy: false, turns: 0, fixes: 0, goal: false, error: null, showHints: !progress.talks[sc.id]?.completed, suggest: [] };
    session.talk.speakFirst = true;
  }
  const T = session.talk;
  const draft = document.getElementById("talkInput")?.value || T.draft || "";
  const bubbles = T.msgs
    .map((m, k) => {
      if (m.role === "assistant") {
        return `<li class="bubble them">
          <p class="es" lang="${esc(lang.code)}">${esc(m.es)}</p>
          ${m.showEn ? `<p class="en">${esc(m.en)}</p>` : ""}
          <span class="bubble-tools">
            <button class="icon sm" data-say="${esc(m.es)}" aria-label="Play">🔊</button>
            <button class="icon sm" data-slow="${esc(m.es)}" aria-label="Play slowly">🐢</button>
            ${m.en ? `<button class="link small" data-en="${k}">${m.showEn ? "Hide English" : "English"}</button>` : ""}
          </span>
        </li>`;
      }
      const f = m.feedback;
      return `<li class="bubble me">
        <p class="es" lang="${esc(lang.code)}">${esc(m.es)}</p>
        ${
          f
            ? f.ok
              ? `<p class="fb ok">✓ Sounds natural</p>`
              : `<div class="fb fix"><p>Better: <strong lang="${esc(lang.code)}">${esc(f.corrected)}</strong> <button class="icon sm" data-say="${esc(f.corrected)}" aria-label="Play correction">🔊</button></p>${f.explanation ? `<p class="small">${esc(f.explanation)}</p>` : ""}${m.saved ? `<p class="small muted">Added to My mistakes</p>` : ""}</div>`
            : m.pending
              ? `<p class="fb small muted">Checking…</p>`
              : ""
        }
      </li>`;
    })
    .join("");
  render(`<header class="top">
      <button class="link" id="quit">✕ Finish</button>
      <span class="small muted">Conversation</span>
    </header>
    <main class="talk">
      <section class="talk-head">
        <h2 class="listen-title">${esc(T.s.title)}</h2>
        <p class="small muted">${esc(T.s.scene)}</p>
        <p class="small"><strong>Goal:</strong> ${esc(T.s.goal)}</p>
        <button class="link small" id="hints">${T.showHints ? "Hide phrases" : "Useful phrases"}</button>
        ${T.showHints ? `<ul class="hints">${(T.s.phrases || []).map((p) => `<li><button class="link" data-fill="${esc(p.es)}" lang="${esc(lang.code)}">${esc(p.es)}</button> <span class="muted small">${esc(p.en)}</span></li>`).join("")}</ul>` : ""}
      </section>
      <ol class="chat" aria-live="polite">${bubbles}${T.busy ? `<li class="bubble them typing">…</li>` : ""}</ol>
      ${T.error ? `<p class="note warn">${esc(T.error)}</p>` : ""}
      ${T.suggest.length && !T.busy ? `<div class="suggest"><span class="small muted">You could say:</span><ul class="hints">${T.suggest.map((p) => `<li><button class="link" data-fill="${esc(p.es)}" lang="${esc(lang.code)}">${esc(p.es)}</button> <span class="muted small">${esc(p.en)}</span></li>`).join("")}</ul></div>` : ""}
      ${T.goal ? `<p class="note good">🎉 Goal complete! Keep chatting or finish when you're ready.</p>` : ""}
      <form class="composer" id="composer" novalidate>
        <label for="talkInput" class="sr">Your message (required)</label>
        <input id="talkInput" lang="${esc(lang.code)}" autocomplete="off" autocapitalize="sentences" maxlength="400" placeholder="Escribe en español…" aria-required="true" aria-describedby="talkHelp" value="${esc(draft)}" ${T.busy ? "disabled" : ""}>
        ${canRecord() ? `<button type="button" class="icon" id="talkMic" aria-label="Say it">🎤</button>` : ""}
        <button class="primary" id="send" ${T.busy ? "disabled" : ""}>Send</button>
        <span id="talkSlot"></span>
        ${T.sendError ? `<p class="field-error" role="alert">${esc(T.sendError)}</p>` : ""}
        <p class="small muted notes" id="talkHelp"><span aria-hidden="true">*</span> means required. Messages can be up to 400 characters.</p>
      </form>
      <button class="secondary big" id="endTalk">${T.goal ? "Finish conversation" : "End conversation"}</button>
    </main>`);
  const chat = $app.querySelector(".chat");
  chat.lastElementChild?.scrollIntoView({ block: "nearest" });
  if (T.speakFirst) {
    T.speakFirst = false;
    setTimeout(() => speakEs(T.msgs[0].es), 200);
  }
  const input = document.getElementById("talkInput");
  if (!T.busy && !("ontouchstart" in window)) input.focus();
  document.getElementById("quit").onclick = () => doneView();
  document.getElementById("endTalk").onclick = () => finishTalk();
  document.getElementById("hints").onclick = () => {
    T.draft = input.value;
    T.showHints = !T.showHints;
    talkView();
  };
  $app.querySelectorAll("[data-fill]").forEach((b) =>
    b.addEventListener("click", () => {
      // Stop at the gap ("Me da tres tacos de…") so the learner fills it in.
      const fill = b.dataset.fill;
      input.value = fill.includes("…") ? fill.slice(0, fill.indexOf("…")) : fill;
      input.focus();
    }),
  );
  $app.querySelectorAll("[data-en]").forEach((b) =>
    b.addEventListener("click", () => {
      T.draft = input.value;
      const m = T.msgs[Number(b.dataset.en)];
      m.showEn = !m.showEn;
      talkView();
    }),
  );
  input.addEventListener("input", () => forms.clearError(input));
  document.getElementById("composer").onsubmit = (e) => {
    e.preventDefault();
    if (T.busy) return;
    const problem = forms.validateMessage(input.value);
    if (problem) {
      forms.showError(input, problem, { after: document.getElementById("talkSlot") });
      return forms.focusFirst(e.target);
    }
    sendTalk(input.value);
  };
  document.getElementById("talkMic")?.addEventListener("click", (e) => talkMic(e.currentTarget, input));
}

async function talkMic(btn, input) {
  if (talkRecording) {
    const rec = talkRecording;
    talkRecording = null;
    btn.classList.remove("live");
    btn.textContent = "…";
    const blob = await rec.stop();
    const res = blob.size ? await transcribe(blob, lang.speechLang) : { text: "" };
    if (!document.body.contains(btn)) return;
    btn.textContent = "🎤";
    if (res.text) input.value = res.text;
    else if (res.error === "limit") session.talk.error = "Today's speech-checking limit is reached. You can still type.";
    return;
  }
  stopSpeaking();
  try {
    btn.classList.add("live");
    btn.textContent = "⏹";
    talkRecording = await startRecording({ maxMs: 15000, onAutoStop: () => talkMic(btn, input) });
  } catch {
    talkRecording = null;
    btn.classList.remove("live");
    btn.textContent = "🎤";
    session.talk.error = "The microphone is blocked. You can still type.";
    talkView();
  }
}

async function sendTalk(text) {
  const T = session.talk;
  text = text.trim();
  if (!text || T.busy) return;
  T.sendError = null;
  const mine = { role: "user", es: text, pending: true };
  T.msgs.push(mine);
  T.busy = true;
  T.error = null;
  T.draft = "";
  T.turns += 1;
  talkView();
  const history = T.msgs.slice(1).map((m) => ({ role: m.role, es: m.es }));
  const res = await sendChat(lang.code, T.s.id, history, level().n);
  if (session?.talk !== T) return; // left the conversation meanwhile
  T.busy = false;
  mine.pending = false;
  if (res.error || !res.reply) {
    T.msgs.pop();
    T.turns -= 1;
    T.draft = text;
    T.sendError = forms.explainFailure({ status: res.status, error: res.code, offline: res.error === "offline" });
    if (res.error === "signin") account.status = "signin";
    return talkView();
  }
  mine.feedback = res.feedback || null;
  if (res.feedback && !res.feedback.ok) {
    T.fixes += 1;
    // Each correction becomes a card in "My mistakes".
    const before = progress.custom;
    progress.custom = extras.addMistake(progress.custom, { ...res.feedback, original: text });
    if (progress.custom !== before) {
      mine.saved = true;
      save();
    }
  }
  T.msgs.push({ role: "assistant", es: res.reply.es, en: res.reply.en });
  T.suggest = res.reply.suggestions || [];
  if (res.reply.goalReached) T.goal = true;
  talkView();
  speakEs(res.reply.es);
}

function finishTalk() {
  const T = session.talk;
  if (T && T.turns > 0) {
    const prev = progress.talks[T.s.id] || { count: 0 };
    progress.talks[T.s.id] = { count: prev.count + 1, completed: prev.completed || T.goal, lastDay: today(), t: Date.now() };
    save();
  }
  nextPhase();
}

// ---------- done ----------

function doneView() {
  const s = session;
  const listened = s?.listen?.recorded;
  const spoken = s?.speak?.i || 0;
  const counted = s && (s.graded > 0 || spoken > 0 || listened || s.talk?.turns > 0);
  const mins = s ? Math.max(1, Math.round((Date.now() - s.started) / 60000)) : 0;
  const savedByGrace = counted && srs.streakOnGrace(progress.streak, today());
  if (counted) {
    progress.streak = srs.recordSessionDay(progress.streak, today());
    logMinutes(mins);
    save();
    syncNow();
  }
  const c = counts();
  const avg = s?.speakScores?.length ? Math.round((s.speakScores.reduce((a, b) => a + b, 0) / s.speakScores.length) * 100) : null;
  render(`${header(true)}
  <main class="done">
    <h1>${counted ? "¡Muy bien!" : "Session ended"}</h1>
    ${
      counted
        ? `<p class="big-streak"><span class="num">${srs.currentStreak(progress.streak, today())}</span> day streak</p>
           ${savedByGrace ? `<p class="note good" id="graceUsed">Your grace day covered yesterday, so the streak carried on. You get another one in a week.</p>` : ""}
           <ul class="summary">
             ${s.graded ? `<li>${plural(s.graded, "card")} reviewed${s.learned ? `, ${s.learned} new` : ""}</li>` : ""}
             ${spoken ? `<li>${plural(spoken, "phrase")} spoken aloud${avg !== null ? ` · ${avg}% of words understood` : ""}</li>` : ""}
             ${listened ? `<li>Listened to “${esc(s.listen.p.title)}”${s.listen.p.questions?.length ? ` · ${s.listen.correct} of ${s.listen.p.questions.length} questions right` : ""}</li>` : ""}
             ${s.talk?.turns ? `<li>Conversation: “${esc(s.talk.s.title)}” · ${plural(s.talk.turns, "message")}${s.talk.fixes ? `, ${plural(s.talk.fixes, "correction")}` : ""}${s.talk.goal ? " · goal complete" : ""}</li>` : ""}
             <li>About ${plural(mins, "minute")}</li>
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
  else if (t.dataset.go === "talks") talksView();
  else if (t.dataset.go === "grammar") grammarView();
  else if (t.dataset.go === "phrasebook") phrasebookView();
  else if (t.dataset.go === "progress") progressView();
  else if (t.dataset.go === "levels") levelsView();
  else if (t.dataset.go === "check") checkView(true);
  else if (t.dataset.lesson) lessonView(t.dataset.lesson);
  else if (t.dataset.start) startSession(t.dataset.start);
  else if (t.dataset.say) speakEs(t.dataset.say);
  else if (t.dataset.slow) speakEs(t.dataset.slow, true);
});

document.addEventListener("keydown", (e) => {
  if (!session || e.target.matches("input, select, textarea")) return;
  const phase = session.cfg.phases[session.phase];
  if (phase !== "cards") {
    if ((e.key === " " || e.key === "Enter") && document.getElementById("next")) {
      e.preventDefault();
      document.getElementById("next").click();
    }
    return;
  }
  if (!session.revealed && (e.key === " " || e.key === "Enter")) {
    e.preventDefault();
    document.getElementById("reveal")?.click();
  } else if (session.revealed && ["1", "2", "3", "4"].includes(e.key)) {
    grade(Number(e.key) - 1);
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") syncNow();
});
window.addEventListener("online", () => account.status === "offline" && syncNow());

// ---------- boot ----------

async function boot() {
  try {
    const { languages } = await (await fetch("data/languages.json")).json();
    lang = languages[0];
    const loaded = await Promise.all(lang.packs.map((p) => fetch(`data/${p.file}`).then((r) => r.json())));
    lang.packs.forEach((meta, i) => {
      packs[meta.id] = { ...meta, items: loaded[i].items, byId: new Map(loaded[i].items.map((it) => [it.id, it])) };
    });
    if (lang.listening) passages = (await (await fetch(`data/${lang.listening}`)).json()).passages;
    if (lang.grammar) lessons = (await (await fetch(`data/${lang.grammar}`)).json()).lessons;
    if (lang.scenarios) scenarios = (await (await fetch(`data/${lang.scenarios}`)).json()).scenarios;
    progress = load();
    const start = parseRoute(location.hash, lessons.map((l) => l.id));
    const opens = { packs: packsView, settings: settingsView, talks: talksView, grammar: grammarView, phrasebook: () => phrasebookView(), progress: progressView, levels: levelsView };
    if (start.screen === "lesson") lessonView(start.id);
    else if (opens[start.screen]) opens[start.screen]();
    else homeView();
    connect();
  } catch (err) {
    $app.innerHTML = `<main><h1>Could not load</h1><p>${esc(err.message)}</p><button class="primary" id="retryLoad">Try again</button></main>`;
    document.getElementById("retryLoad").addEventListener("click", () => location.reload()); // no inline handler: the page's CSP forbids them
  }
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}

boot();
