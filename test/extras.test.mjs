import test from "node:test";
import assert from "node:assert/strict";
import * as extras from "../public/js/extras.js";
import { itemId } from "../scripts/build-data.mjs";
import { mergeProgress } from "../public/js/merge.js";
import { localDayNumber, localHour, latestPracticed, reminderHourOf, needsReminder, reminderEmail, runNightly, emailKey } from "../src/nightly.js";
import * as srs from "../public/js/srs.js";

test("the app and the build agree on item ids", () => {
  for (const s of ["¿Dónde está el baño?", "Quiero dos tacos, por favor.", "sí"]) assert.equal(extras.itemId(s), itemId(s));
});

test("a correction becomes a card once, with the explanation and what you said", () => {
  let c = extras.addMistake({}, { corrected: "Quiero dos tacos.", english: "I want two tacos.", explanation: "Plural.", original: "Quiero dos taco" }, 5);
  const [id] = Object.keys(c);
  assert.equal(c[id].en, "I want two tacos.");
  assert.match(c[id].note, /Plural\. · You said: Quiero dos taco/);
  assert.equal(extras.addMistake(c, { corrected: "Quiero dos tacos.", english: "x" }), c, "no duplicate");
  assert.deepEqual(extras.addMistake({}, { corrected: "Hola", english: "" }), {}, "needs a translation");
  const pack = extras.minePack({ ...c, gone: { es: "x", en: "y", deleted: true } });
  assert.equal(pack.items.length, 1);
  // Its cards flow through the normal scheduler.
  const { fresh } = srs.collect([pack], {}, 10);
  assert.deepEqual(fresh.map((f) => f.key), [`mine/${id}:f`]);
});

test("trip mode focuses new cards on the trip's packs within 90 days", () => {
  const fresh = [
    { key: "florida/a:f", pack: "florida" },
    { key: "getting-around/b:f", pack: "getting-around" },
    { key: "mine/c:f", pack: "mine" },
  ];
  const today = srs.dayNumber(new Date(2026, 10, 9));
  assert.equal(extras.tripDaysLeft({ date: "2026-11-19" }, today), 10);
  assert.deepEqual(extras.applyTrip(fresh, { place: "mexico", date: "2026-11-19" }, today).map((f) => f.pack), ["mine", "getting-around"]);
  assert.equal(extras.applyTrip(fresh, { place: "mexico", date: "2027-11-19" }, today), fresh, "too far away");
  assert.equal(extras.applyTrip(fresh, { place: "mexico", date: "2026-01-01" }, today), fresh, "in the past");
  assert.equal(extras.applyTrip(fresh, null, today), fresh);
});

test("a missed spoken phrase comes back tomorrow", () => {
  assert.equal(extras.bringForward({ due: 50, interval: 30 }, 20, 1).due, 21);
  const soon = { due: 21 };
  assert.equal(extras.bringForward(soon, 20), soon);
});

test("practice stats add up minutes and project milestones", () => {
  const minutes = {};
  for (let d = 71; d <= 100; d++) minutes[d] = 30;
  const st = extras.practiceStats(minutes, 100);
  assert.equal(st.totalMin, 900);
  assert.equal(st.last7, 210);
  assert.equal(st.week.length, 7);
  assert.equal(st.pace30, 30);
  // 150 h - 15 h = 135 h at 30 min/day = 270 days
  assert.equal(st.projections[0].daysToStart, 270);
  assert.equal(extras.practiceStats({}, 100).projections[0].daysToStart, null);
});

test("phrasebook search ignores accents and case", () => {
  const packs = [{ title: "P", items: [{ id: "1", es: "¿Dónde está el baño?", en: "Where is the bathroom?" }, { id: "2", es: "El baño", en: "Bathroom" }] }];
  assert.equal(extras.searchPhrases(packs, "DONDE banO").length, 1);
  assert.equal(extras.searchPhrases(packs, "bathroom")[0].es, "El baño", "starts-with ranks first");
  assert.deepEqual(extras.searchPhrases(packs, "  "), []);
});

test("sync merges mistakes and minutes", () => {
  const m = mergeProgress({ cards: {}, custom: { a: { es: "x", t: 1 } }, minutes: { 5: 10 } }, { cards: {}, custom: { a: { es: "x", deleted: true, t: 2 } }, minutes: { 5: 25, 6: 3 } });
  assert.equal(m.custom.a.deleted, true);
  assert.deepEqual(m.minutes, { 5: 25, 6: 3 });
});

test("nightly: local day, reminder rules and the email", async () => {
  // 01:00 UTC on Nov 10 is still Nov 9 in Chicago.
  const at = new Date(Date.UTC(2026, 10, 10, 1, 0));
  const day = localDayNumber(at, "America/Chicago");
  assert.equal(day, srs.dayNumber(new Date(2026, 10, 9)));
  assert.equal(needsReminder({ streak: { lastDay: day } }, day), false);
  assert.equal(needsReminder({ streak: { lastDay: day - 1, count: 4 } }, day), true);
  assert.equal(needsReminder({ streak: { lastDay: day - 1 }, settings: { reminders: false } }, day), false);
  assert.equal(needsReminder(null, day), false);
  const mail = reminderEmail({ from: "a@example.com", to: "b@example.com", progress: { streak: { lastDay: day - 1, count: 4 } }, appUrl: "https://x", today: day });
  assert.match(mail.subject, /4-day/);
  assert.match(mail.raw, /^From: Spanish Practice <a@example\.com>/);
  assert.match(mail.raw, /Content-Transfer-Encoding: base64/);
  assert.equal((await emailKey("Me@X.com")).length, 24);
});

test("nightly: backs up, prunes old backups, and reminds only those who haven't practiced", async () => {
  const day = localDayNumber(new Date(Date.UTC(2026, 10, 10, 1)), "America/Chicago");
  const stores = {
    "a@x.com": { streak: { lastDay: day - 1, count: 3 }, cards: {} },
    "b@x.com": { streak: { lastDay: day, count: 9 }, cards: {} },
  };
  const r2 = new Map();
  for (let i = 1; i <= 32; i++) r2.set(`backups/${await emailKey("a@x.com")}/es-MX/2026-10-${String(i).padStart(2, "0")}.json`, "{}");
  const sent = [];
  const env = {
    ACCESS_EMAILS: "a@x.com, b@x.com, c@x.com",
    TIME_ZONE: "America/Chicago",
    EMAIL_FROM: "lang@example.com",
    APP_URL: "https://app",
    PROGRESS: { idFromName: (n) => n, get: (id) => ({ get: async () => stores[id] || null }) },
    DATA: {
      put: async (k, v) => r2.set(k, v),
      list: async ({ prefix }) => ({ objects: [...r2.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
      delete: async (keys) => keys.forEach((k) => r2.delete(k)),
    },
    EMAIL: { send: async (m) => sent.push(m) },
    TEST_EMAIL_MESSAGE: class {
      constructor(from, to, raw) {
        Object.assign(this, { from, to, raw });
      }
    },
  };
  const results = await runNightly(env, new Date(Date.UTC(2026, 10, 10, 1)));
  assert.deepEqual(results.map((r) => [r.email, r.backedUp, r.reminded]), [
    ["a@x.com", true, true],
    ["b@x.com", true, false],
    ["c@x.com", false, false],
  ]);
  assert.deepEqual(sent.map((m) => m.to), ["a@x.com"]);
  const aKey = await emailKey("a@x.com");
  const aKeys = [...r2.keys()].filter((k) => k.includes(`/${aKey}/`));
  assert.equal(aKeys.length, 30, "keeps the last 30 backups");
  assert.ok(aKeys.some((k) => k.endsWith("2026-11-10.json")));
});

test("streak: one missed day a week is forgiven", () => {
  let s = { count: 0, lastDay: null, best: 0 };
  for (const d of [100, 101, 102]) s = srs.recordSessionDay(s, d);
  assert.equal(s.count, 3);
  // day 103 missed: on day 104 the streak is held by the grace day
  assert.equal(srs.currentStreak(s, 103), 3);
  assert.equal(srs.streakOnGrace(s, 103), false);
  assert.equal(srs.streakOnGrace(s, 104), true);
  assert.equal(srs.currentStreak(s, 104), 3);
  assert.equal(srs.currentStreak(s, 105), 0, "two missed days end it");
  s = srs.recordSessionDay(s, 104);
  assert.deepEqual(s, { count: 4, lastDay: 104, best: 4, graceDay: 103 });
  // a second miss inside the week is not forgiven
  assert.equal(srs.streakOnGrace(s, 106), false);
  assert.equal(srs.currentStreak(s, 106), 0);
  assert.equal(srs.recordSessionDay(s, 106).count, 1);
  assert.equal(srs.recordSessionDay(s, 106).graceDay, 103, "the grace day used is remembered across a reset");
  // a week later it is available again
  for (const d of [105, 106, 107, 108, 109, 110]) s = srs.recordSessionDay(s, d);
  assert.equal(s.count, 10);
  assert.equal(srs.streakOnGrace(s, 112), true);
  assert.equal(srs.recordSessionDay(s, 112).count, 11);
  // nothing to forgive without a streak
  assert.equal(srs.streakOnGrace({ count: 0, lastDay: 98, best: 0 }, 100), false);
  assert.equal(srs.streakOnGrace(null, 100), false);
});

test("reminder: the grace day says it is the last chance; the language is named", () => {
  const mail = reminderEmail({ from: "a@example.com", to: "b@example.com", progress: { streak: { lastDay: 98, count: 6 } }, appUrl: "https://x", today: 100, language: "French" });
  assert.equal(mail.subject, "Last day to keep your 6-day French streak");
  assert.match(mail.body, /grace day/);
  assert.match(mail.raw, /^From: French Practice <a@example\.com>/);
  assert.equal(reminderEmail({ from: "a@example.com", to: "b", progress: { streak: { lastDay: 90, count: 6 } }, appUrl: "x", today: 100 }).subject, "Time for a little Spanish");
});

test("hourly job: each person's reminder hour, every language, one email a day", async () => {
  const tz = "America/Chicago";
  assert.equal(localHour(new Date(Date.UTC(2026, 10, 10, 1)), tz), 19);
  assert.equal(localHour(new Date(Date.UTC(2026, 6, 10, 5)), tz), 0);
  assert.equal(reminderHourOf({ settings: { reminderHour: 7 } }), 7);
  assert.equal(reminderHourOf({ settings: { reminderHour: 99 } }), 19);
  assert.equal(reminderHourOf(null), 19);
  const es = { lang: "es-MX", name: "Spanish", progress: { streak: { lastDay: 50, count: 2 }, settings: { t: 1 } } };
  const fr = { lang: "fr-FR", name: "French", progress: { streak: { lastDay: 60, count: 5 }, settings: { t: 9, reminderHour: 7 } } };
  assert.equal(latestPracticed([es, fr, { lang: "de-DE", name: "German", progress: null }]).name, "French");
  assert.equal(latestPracticed([{ lang: "x", progress: null }]), null);

  const at7pm = new Date(Date.UTC(2026, 10, 10, 1)), at7am = new Date(Date.UTC(2026, 10, 9, 13)), day = localDayNumber(at7pm, tz);
  const langs = [{ code: "es-MX", name: "Spanish" }, { code: "fr-FR", name: "French" }];
  const stores = {
    // default hour (7 pm), Spanish only
    "a@x.com": { "es-MX": { streak: { lastDay: day - 1, count: 3 }, cards: {} } },
    // chose 7 am; French is the language in use
    "b@x.com": { "es-MX": { streak: { lastDay: day - 30, count: 1 }, cards: {} }, "fr-FR": { streak: { lastDay: day - 1, count: 8 }, settings: { reminderHour: 7, t: 5 }, cards: {} } },
    // practiced French today: no reminder for Spanish either
    "c@x.com": { "es-MX": { streak: { lastDay: day - 1, count: 4 }, cards: {} }, "fr-FR": { streak: { lastDay: day, count: 1 }, cards: {} } },
  };
  const r2 = new Map(), sent = [];
  const env = {
    ACCESS_EMAILS: "a@x.com, b@x.com, c@x.com", TIME_ZONE: tz, EMAIL_FROM: "lang@example.com", APP_URL: "https://app",
    PROGRESS: { idFromName: (n) => n, get: (id) => ({ get: async (lang) => stores[id]?.[lang] || null }) },
    DATA: { put: async (k, v) => r2.set(k, v), list: async ({ prefix }) => ({ objects: [...r2.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }), delete: async (keys) => keys.forEach((k) => r2.delete(k)) },
    EMAIL: { send: async (m) => sent.push(m) },
    TEST_EMAIL_MESSAGE: class { constructor(from, to, raw) { Object.assign(this, { from, to, raw }); } },
  };
  // 7 pm Central (01:00 UTC): the daily backup of every language, and the 7 pm reminders
  let res = await runNightly(env, at7pm, langs);
  assert.deepEqual(res.map((r) => [r.backedUp, r.reminded]), [[true, true], [true, false], [true, false]]);
  assert.deepEqual(sent.map((m) => m.to), ["a@x.com"]);
  assert.equal([...r2.keys()].length, 5, "one backup per person per language with progress");
  assert.ok([...r2.keys()].some((k) => k.includes("/fr-FR/2026-11-10.json")));
  // 7 am Central: only the person who chose it, about the language they use; no backups at this hour
  sent.length = 0;
  res = await runNightly(env, at7am, langs);
  assert.deepEqual(res.map((r) => [r.backedUp, r.reminded]), [[false, false], [false, true], [false, false]]);
  assert.match(sent[0].raw, /Subject: Keep your 8-day French streak going/);
  // any other hour: nothing
  sent.length = 0;
  await runNightly(env, new Date(Date.UTC(2026, 10, 9, 16)), langs);
  assert.equal(sent.length, 0);
});

test("new phrases come from one phrase pack at a time", () => {
  const fresh = [
    { key: "essentials/a:f", pack: "essentials" },
    { key: "core/b:f", pack: "core" },
    { key: "food-lodging/c:f", pack: "food-lodging" },
    { key: "food-lodging/d:r", pack: "food-lodging" },
    { key: "mine/e:f", pack: "mine" },
  ];
  const isWords = (id) => id === "core";
  assert.deepEqual(extras.focusNew(fresh, isWords).map((f) => f.key), ["essentials/a:f", "core/b:f", "food-lodging/d:r", "mine/e:f"]);
  // Essentials finished: the next pack opens.
  assert.deepEqual(extras.focusNew(fresh.slice(1), isWords).map((f) => f.pack), ["core", "food-lodging", "food-lodging", "mine"]);
  // A Florida trip puts the Florida pack ahead of the usual order.
  const trip = extras.applyTrip([...fresh, { key: "florida/f:f", pack: "florida" }].slice(1), { place: "florida", date: "2026-11-19" }, srs.dayNumber(new Date(2026, 10, 9)));
  assert.ok(extras.focusNew(trip, isWords).some((f) => f.pack === "florida"));
  assert.ok(!extras.focusNew(trip, isWords).some((f) => f.key === "food-lodging/c:f"));
});

test("scenes wait until their phrases have been studied", () => {
  const items = [...Array(10)].map((_, i) => ({ id: `r${i}`, section: "Restaurants" })).concat([{ id: "h0", section: "Lodging" }]);
  const packsById = { "food-lodging": { id: "food-lodging", title: "Food and lodging", items }, essentials: { id: "essentials", items: [{ id: "hola" }] } };
  const cards = { "essentials/hola:f": {}, "food-lodging/r0:f": {}, "food-lodging/h0:f": {} };
  assert.deepEqual(extras.readiness("food-lodging/Restaurants", packsById, cards), { ready: false, left: 7, title: "Food and lodging" });
  assert.ok(extras.readiness("food-lodging/Lodging", packsById, cards).ready, "a small section needs all of it");
  const scenes = [{ id: "taqueria", needs: "food-lodging/Restaurants" }, { id: "hello", needs: "essentials" }, { id: "hotel", needs: "food-lodging/Lodging" }];
  assert.equal(extras.pickReady(scenes, {}, packsById, cards).id, "hello");
  assert.equal(extras.pickReady(scenes, { hello: { t: 5 } }, packsById, cards).id, "hotel");
  assert.equal(extras.pickReady(scenes, {}, packsById, {}), undefined);
});

test("the ladder places, gates and checks", () => {
  const cards = (n, interval = 4) => Object.fromEntries([...Array(n)].map((_, i) => [`core/w${i}:f`, { interval }]));
  assert.equal(extras.placement({ "core/a:f": { interval: 1 }, "core/a:r": { interval: 9 } }), 1);
  assert.equal(extras.placement(cards(40)), 2);
  assert.equal(extras.placement(cards(900)), 5);
  // Knowing enough cards offers the check; it does not move the level by itself.
  const l = extras.levelInfo(cards(45), 1);
  assert.equal(l.n, 1);
  assert.ok(l.canCheck);
  assert.equal(l.next.name, "Beginner");
  assert.equal(extras.levelInfo(cards(45), 2).toNext, 75);
  assert.equal(extras.levelInfo(cards(900), 5).next, null);
  assert.equal(extras.levelInfo(cards(900), 5).canCheck, false);
  assert.equal(extras.levelInfo(cards(0), "auto").n, 1, "an unset level falls back to placement");
  assert.deepEqual(extras.LEVELS.map((x) => x.from), [...extras.LEVELS.map((x) => x.from)].sort((a, b) => a - b));
});

test("multiple choice and the level-up check", () => {
  const items = ["uno", "dos", "tres", "cuatro", "cinco"].map((es, i) => ({ id: es, es, en: `n${i}` }));
  const c = extras.pickChoices(items[0], items, "en", 3);
  assert.equal(c.options.length, 3);
  assert.equal(c.options[c.answer], "n0");
  assert.equal(new Set(c.options).size, 3);
  const pack = { id: "core", items };
  const cards = { "core/uno:f": { interval: 4 }, "core/dos:f": { interval: 1 } };
  const up = extras.checkQuestions([pack], cards, 2);
  assert.deepEqual(up.map((q) => q.prompt).sort(), ["dos", "uno"], "only studied cards are asked");
  assert.ok(up.every((q) => q.spanishPrompt && q.options[q.answer].startsWith("n")));
  const high = extras.checkQuestions([pack], cards, 4);
  assert.ok(high.every((q) => !q.spanishPrompt && q.options[q.answer] === q.es), "higher checks ask for the Spanish");
});

test("scenes also wait for the learner's level", () => {
  const packsById = { essentials: { id: "essentials", items: [{ id: "hola" }] } };
  const cards = { "essentials/hola:f": {} };
  const scenes = [1, 2, 3, 4].map((level) => ({ id: `s${level}`, needs: "essentials", level }));
  assert.equal(extras.sceneReady(scenes[2], 2, packsById, cards).ready, false);
  assert.equal(extras.sceneReady(scenes[2], 2, packsById, cards).levelOk, false);
  assert.equal(extras.pickReady(scenes, {}, packsById, cards, 1).id, "s1");
  assert.equal(extras.pickReady(scenes, {}, packsById, cards, 3).id, "s3", "the hardest open scene first");
  assert.equal(extras.pickReady(scenes, { s3: { t: 9 }, s2: { t: 5 } }, packsById, cards, 3).id, "s1");
  assert.equal(extras.pickReady(scenes, { s4: { t: 9 }, s3: { t: 5 } }, packsById, cards, 4).id, "s2", "level 1 scenes drop away by level 4");
});
