import test from "node:test";
import assert from "node:assert/strict";
import * as srs from "../public/js/srs.js";

test("a new card graded Good comes back tomorrow, then in 3 days, then grows", () => {
  let c = srs.schedule(srs.newCard(), srs.GOOD, 100);
  assert.equal(c.interval, 1);
  assert.equal(c.due, 101);
  c = srs.schedule(c, srs.GOOD, 101);
  assert.equal(c.interval, 3);
  c = srs.schedule(c, srs.GOOD, 104);
  assert.equal(c.interval, Math.round(3 * 2.5));
});

test("Again keeps the card due today, counts a lapse, and lowers ease", () => {
  const learned = srs.schedule(srs.newCard(), srs.GOOD, 100);
  const c = srs.schedule(learned, srs.AGAIN, 101);
  assert.equal(c.due, 101);
  assert.equal(c.interval, 0);
  assert.equal(c.lapses, 1);
  assert.ok(c.ease < learned.ease);
});

test("ease never drops below 1.3", () => {
  let c = srs.newCard();
  for (let i = 0; i < 20; i++) c = srs.schedule(c, srs.AGAIN, 1);
  assert.equal(c.ease, 1.3);
});

test("intervals are ordered Again < Hard <= Good < Easy", () => {
  const c = { reps: 3, lapses: 0, ease: 2.5, interval: 10, due: 50 };
  const [a, h, g, e] = srs.previewIntervals(c, 50);
  assert.ok(a < h && h <= g && g < e, `${a} ${h} ${g} ${e}`);
});

test("collect finds due cards, new cards, and unlocks reverse cards", () => {
  const packs = [{ id: "p", items: [{ id: "a" }, { id: "b" }, { id: "c" }] }];
  const cards = {
    "p/a:f": { ...srs.newCard(), interval: 1, due: 10 },
    "p/b:f": { ...srs.newCard(), interval: 5, due: 20 },
  };
  const { due, fresh } = srs.collect(packs, cards, 10);
  assert.deepEqual(due, ["p/a:f"]);
  assert.deepEqual(fresh.map((f) => f.key), ["p/b:r", "p/c:f"]);
});

test("pickNew mixes packs and respects the limit", () => {
  const fresh = [
    { key: "x/1:f", pack: "x" }, { key: "x/2:f", pack: "x" }, { key: "x/3:f", pack: "x" },
    { key: "y/1:f", pack: "y" }, { key: "y/2:f", pack: "y" },
  ];
  assert.deepEqual(srs.pickNew(fresh, 4), ["x/1:f", "y/1:f", "x/2:f", "y/2:f"]);
  assert.deepEqual(srs.pickNew(fresh, 0), []);
});

test("streak grows on consecutive days and resets after a gap", () => {
  let s = srs.recordSessionDay(null, 100);
  assert.equal(s.count, 1);
  s = srs.recordSessionDay(s, 100);
  assert.equal(s.count, 1);
  s = srs.recordSessionDay(s, 101);
  assert.equal(s.count, 2);
  assert.equal(srs.currentStreak(s, 102), 2, "still alive the next day before practicing");
  assert.equal(srs.currentStreak(s, 103), 2, "one missed day is forgiven (the grace day; see extras.test.mjs)");
  assert.equal(srs.currentStreak(s, 104), 0, "two missed days end it");
  s = srs.recordSessionDay(s, 104);
  assert.equal(s.count, 1);
  assert.equal(s.best, 2);
});

test("dayNumber uses the local calendar date", () => {
  assert.equal(srs.dayNumber(new Date(2026, 10, 8, 23, 59)), srs.dayNumber(new Date(2026, 10, 8, 0, 1)));
  assert.equal(srs.dayNumber(new Date(2026, 10, 9, 0, 1)) - srs.dayNumber(new Date(2026, 10, 8, 23, 59)), 1);
});
