// The daily limits on paid AI use (src/limits.js, takeQuota in src/store.js): a broken setting never turns a limit
// off, and the voice is limited by characters as well as by calls.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DAILY_LIMITS, dailyLimit } from "../src/limits.js";
import { takeQuota, takeCall } from "../src/store.js";

function fakeStorage() {
  const m = new Map();
  return {
    m,
    async get(k) { return m.get(k); },
    async put(k, v) { if (typeof k === "object") for (const [a, b] of Object.entries(k)) m.set(a, b); else m.set(k, v); },
    async delete(k) { for (const x of Array.isArray(k) ? k : [k]) m.delete(x); },
    async list({ prefix }) { return new Map([...m].filter(([k]) => k.startsWith(prefix))); },
  };
}

test("a missing, empty or mistyped limit setting falls back to its default, never to no limit", () => {
  for (const name of Object.keys(DAILY_LIMITS)) {
    for (const bad of [undefined, null, "", "  ", "40o", "abc", "-5", "1.5", "1e9", "Infinity", "NaN", "0x10", -1, 2.5, NaN, Infinity, true, {}]) {
      assert.equal(dailyLimit({ [name]: bad }, name), DAILY_LIMITS[name], `${name}=${String(bad)}`);
    }
    assert.equal(dailyLimit(undefined, name), DAILY_LIMITS[name]);
    assert.equal(dailyLimit({ [name]: "25" }, name), 25);
    assert.equal(dailyLimit({ [name]: " 25 " }, name), 25);
    assert.equal(dailyLimit({ [name]: 25 }, name), 25);
    assert.equal(dailyLimit({ [name]: "0" }, name), 0, "0 turns the feature off");
  }
  assert.throws(() => dailyLimit({}, "NOPE_DAILY_LIMIT"));
});

test("every limit in wrangler.jsonc has a default and reads as the number written there", () => {
  const vars = [...readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8").matchAll(/"(\w+_DAILY_LIMIT)"\s*:\s*"([^"]*)"/g)];
  const names = vars.map((v) => v[1]).sort();
  assert.deepEqual(names, Object.keys(DAILY_LIMITS).sort());
  for (const [, name, value] of vars) assert.equal(dailyLimit({ [name]: value }, name), Number(value), name);
  // The Worker reads every limit through dailyLimit(), never Number(env.X || default), which a typo turns off.
  const worker = readFileSync(new URL("../src/worker.js", import.meta.url), "utf8");
  assert.doesNotMatch(worker, /env\.\w+_DAILY_LIMIT/);
});

test("a limit that is not a number refuses the call instead of allowing every call", async () => {
  const s = fakeStorage();
  for (const limit of [NaN, undefined, "400", -1, 1.5, Infinity]) assert.equal(await takeCall(s, "chat", "2026-12-08", limit), false, String(limit));
  assert.equal(s.m.size, 0);
});

test("the voice is limited by characters as well as calls, both taken or neither", async () => {
  const s = fakeStorage();
  const day = "2026-12-08";
  const voice = (chars) => takeQuota(s, day, [{ kind: "tts", limit: 10, amount: 1 }, { kind: "tts-chars", limit: 100, amount: chars }]);
  assert.equal(await voice(60), true);
  assert.equal(await voice(40), true, "exactly the limit is allowed");
  assert.equal(await voice(1), false, "over the character limit");
  assert.deepEqual(Object.fromEntries(s.m), { "tts:2026-12-08": 2, "tts-chars:2026-12-08": 100 }, "a refused call takes nothing");
  // A long phrase is refused while short ones still fit.
  const t = fakeStorage();
  const long = (chars) => takeQuota(t, day, [{ kind: "tts", limit: 10, amount: 1 }, { kind: "tts-chars", limit: 100, amount: chars }]);
  assert.equal(await long(90), true);
  assert.equal(await long(20), false);
  assert.equal(await long(10), true);
  // The call limit still holds on its own.
  const u = fakeStorage();
  for (let i = 0; i < 10; i++) assert.equal(await takeQuota(u, day, [{ kind: "tts", limit: 10, amount: 1 }, { kind: "tts-chars", limit: 100, amount: 1 }]), true);
  assert.equal(await takeQuota(u, day, [{ kind: "tts", limit: 10, amount: 1 }, { kind: "tts-chars", limit: 100, amount: 1 }]), false);
  assert.equal(u.m.get("tts-chars:2026-12-08"), 10);
});

test("a new day starts the counters afresh and removes the old ones, without touching other kinds", async () => {
  const s = fakeStorage();
  const take = (day, chars) => takeQuota(s, day, [{ kind: "tts", limit: 5, amount: 1 }, { kind: "tts-chars", limit: 100, amount: chars }]);
  assert.equal(await take("2026-12-07", 100), true);
  assert.equal(await takeCall(s, "chat", "2026-12-07", 3), true);
  assert.equal(await take("2026-12-07", 1), false);
  assert.equal(await take("2026-12-08", 100), true);
  assert.deepEqual([...s.m.keys()].sort(), ["chat:2026-12-07", "tts-chars:2026-12-08", "tts:2026-12-08"]);
});
