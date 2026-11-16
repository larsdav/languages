import test from "node:test";
import assert from "node:assert/strict";
import * as extras from "../public/js/extras.js";
import { itemId } from "../scripts/build-data.mjs";
import { mergeProgress } from "../public/js/merge.js";
import { localDayNumber, needsReminder, reminderEmail, runNightly, emailKey } from "../src/nightly.js";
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
