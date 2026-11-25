import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mergeProgress } from "../public/js/merge.js";
import { compareSpeech, normalize } from "../public/js/compare.js";
import { clozeWord } from "../public/js/cloze.js";
import * as srs from "../public/js/srs.js";
import { validateListening } from "../scripts/build-data.mjs";
import { accessEmail, sameOrigin, _resetCertCache } from "../src/access.js";

// ----- sync merge -----

test("merge keeps the newer review of each card from either device", () => {
  const phone = { cards: { a: { interval: 3, t: 200 }, b: { interval: 1, t: 100 } } };
  const laptop = { cards: { a: { interval: 1, t: 100 }, b: { interval: 7, t: 300 }, c: { interval: 1, t: 50 } } };
  const m = mergeProgress(phone, laptop);
  assert.equal(m.cards.a.interval, 3);
  assert.equal(m.cards.b.interval, 7);
  assert.ok(m.cards.c);
});

test("merge combines streaks, history and today's counts sensibly", () => {
  const a = { cards: {}, streak: { count: 5, lastDay: 10, best: 5 }, history: { 9: 20, 10: 5 }, daily: { day: 10, newCount: 4, reviewed: 10 } };
  const b = { cards: {}, streak: { count: 2, lastDay: 11, best: 9 }, history: { 10: 8 }, daily: { day: 10, newCount: 6, reviewed: 3 } };
  const m = mergeProgress(a, b);
  assert.deepEqual(m.streak, { count: 2, lastDay: 11, best: 9 });
  assert.deepEqual(m.history, { 9: 20, 10: 8 });
  assert.deepEqual(m.daily, { day: 10, newCount: 6, reviewed: 10 });
});

test("merge respects a newer unflag (tombstone) and newer settings", () => {
  const a = { cards: {}, flags: { x: { es: "hola", t: 10 } }, settings: { rate: 0.9, t: 5 } };
  const b = { cards: {}, flags: { x: { es: "hola", deleted: true, t: 20 } }, settings: { rate: 1.1, t: 6 } };
  const m = mergeProgress(a, b);
  assert.equal(m.flags.x.deleted, true);
  assert.equal(m.settings.rate, 1.1);
  assert.deepEqual(mergeProgress(null, b), b);
});

// ----- speech comparison -----

test("speech comparison ignores accents, case and punctuation", () => {
  assert.deepEqual(normalize("¿Dónde está el BAÑO?"), ["donde", "esta", "el", "bano"]);
  const r = compareSpeech("¿Dónde está el baño?", "donde esta el bano");
  assert.equal(r.score, 1);
});

test("speech comparison marks missed words and keeps going after them", () => {
  const r = compareSpeech("Un boleto de ida y vuelta", "un boleto de vuelta");
  assert.deepEqual(r.words.map((w) => w.ok), [true, true, true, false, false, true]);
  assert.equal(r.score, 4 / 6);
  assert.equal(compareSpeech("Hola", "").score, 0);
});

// ----- fill in the blank -----

test("fill-in-the-blank hides the longest useful word", () => {
  assert.deepEqual(clozeWord("¿Dónde está el baño?"), { before: "¿", word: "Dónde", after: " está el baño?" });
  assert.equal(clozeWord("Pare aquí, por favor").word, "Pare");
  assert.equal(clozeWord("Hola"), null);
  assert.equal(clozeWord("Lléveme a esta dirección, por favor").word, "dirección");
});

test("phrases unlock a fill-in card alongside the reverse card", () => {
  const packs = [{ id: "p", kind: "phrases", items: [{ id: "x", es: "Pare aquí, por favor" }] }];
  const cards = { "p/x:f": { ...srs.newCard(), interval: 5, due: 99 } };
  assert.deepEqual(srs.collect(packs, cards, 10).fresh.map((f) => f.key), ["p/x:r", "p/x:c"]);
  const words = [{ id: "p", kind: "words", items: [{ id: "x", es: "Pare aquí, por favor" }] }];
  assert.deepEqual(srs.collect(words, cards, 10).fresh.map((f) => f.key), ["p/x:r"]);
});

// ----- listening content -----

test("listening dialogues are well formed", () => {
  const { passages } = JSON.parse(readFileSync(new URL("../content/es-MX/listening.json", import.meta.url)));
  assert.ok(passages.length >= 10);
  validateListening(passages);
  assert.throws(() => validateListening([{ id: "a", title: "t", lines: [{ who: "A", es: "x", en: "y" }], questions: [{ q: "?", options: ["a"], answer: 3 }] }]));
});

// ----- sign-in check -----

const TEAM = "team.cloudflareaccess.com";
const b64url = (buf) => Buffer.from(buf).toString("base64url");

async function makeToken(claims, { kid = "k1", keyPair } = {}) {
  const header = b64url(JSON.stringify({ alg: "RS256", kid, typ: "JWT" }));
  const body = b64url(JSON.stringify(claims));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keyPair.privateKey, new TextEncoder().encode(`${header}.${body}`));
  return `${header}.${body}.${b64url(sig)}`;
}

test("Access sign-in: accepts a valid token and rejects bad ones", async () => {
  _resetCertCache();
  const keyPair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = { ...(await crypto.subtle.exportKey("jwk", keyPair.publicKey)), kid: "k1" };
  const fetcher = async (url) => {
    assert.equal(url, `https://${TEAM}/cdn-cgi/access/certs`);
    return new Response(JSON.stringify({ keys: [jwk] }));
  };
  const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_EMAILS: "me@example.com", ACCESS_AUD: "aud1" };
  const now = Date.now();
  const good = { email: "Me@Example.com", iss: `https://${TEAM}`, aud: ["aud1"], exp: now / 1000 + 600 };
  const req = (token, where = "header") =>
    new Request("https://x/api/me", { headers: where === "header" ? { "cf-access-jwt-assertion": token } : { cookie: `a=b; CF_Authorization=${token}` } });

  assert.equal(await accessEmail(req(await makeToken(good, { keyPair })), env, { fetcher, now }), "me@example.com");
  assert.equal(await accessEmail(req(await makeToken(good, { keyPair }), "cookie"), env, { fetcher, now }), "me@example.com");
  assert.equal(await accessEmail(req(await makeToken({ ...good, email: "other@example.com" }, { keyPair })), env, { fetcher, now }), null);
  assert.equal(await accessEmail(req(await makeToken({ ...good, aud: ["other"] }, { keyPair })), env, { fetcher, now }), null);
  assert.equal(await accessEmail(req(await makeToken({ ...good, exp: now / 1000 - 1 }, { keyPair })), env, { fetcher, now }), null);
  assert.equal(await accessEmail(req(await makeToken({ ...good, iss: "https://evil.example" }, { keyPair })), env, { fetcher, now }), null);
  assert.equal(await accessEmail(req(await makeToken(good, { keyPair, kid: "nope" })), env, { fetcher, now }), null);
  const t = await makeToken(good, { keyPair });
  const tampered = t.split(".");
  tampered[1] = b64url(JSON.stringify({ ...good, email: "me@example.com", exp: now / 1000 + 99999 }));
  assert.equal(await accessEmail(req(tampered.join(".")), env, { fetcher, now }), null);
  assert.equal(await accessEmail(new Request("https://x/api/me"), env, { fetcher, now }), null);
  assert.equal(await accessEmail(req(await makeToken(good, { keyPair })), { ...env, ACCESS_EMAILS: "" }, { fetcher, now }), null);
  // without the app's audience tag configured nobody gets in (a token for another app on the team would otherwise pass)
  assert.equal(await accessEmail(req(await makeToken(good, { keyPair })), { ...env, ACCESS_AUD: "" }, { fetcher, now }), null);
  // a list of audiences: the app's own and Home's (which forwards /spanish/ here); any other still fails
  const both = { ...env, ACCESS_AUD: "aud1, home-aud" };
  assert.equal(await accessEmail(req(await makeToken({ ...good, aud: ["home-aud"] }, { keyPair })), both, { fetcher, now }), "me@example.com");
  assert.equal(await accessEmail(req(await makeToken(good, { keyPair })), both, { fetcher, now }), "me@example.com");
  assert.equal(await accessEmail(req(await makeToken({ ...good, aud: ["other"] }, { keyPair })), both, { fetcher, now }), null);
  assert.equal(await accessEmail(req(await makeToken({ ...good, aud: ["home-aud"], email: "other@example.com" }, { keyPair })), both, { fetcher, now }), null);
  assert.equal(await accessEmail(req(await makeToken({ ...good, aud: ["home-aud"] }, { keyPair })), { ...env, ACCESS_AUD: " , " }, { fetcher, now }), null);
  assert.equal(await accessEmail(req(await makeToken({ ...good, aud: undefined }, { keyPair })), env, { fetcher, now }), null);
});

test("writes must come from the app's own pages", async () => {
  const url = new URL("https://app.example/api/progress");
  const req = (headers) => new Request(url, { method: "PUT", headers });
  assert.equal(sameOrigin(req({ origin: "https://app.example" }), url), true);
  assert.equal(sameOrigin(req({ origin: "https://evil.example" }), url), false);
  assert.equal(sameOrigin(req({ "sec-fetch-site": "same-origin" }), url), true);
  assert.equal(sameOrigin(req({ "sec-fetch-site": "cross-site" }), url), false);
  assert.equal(sameOrigin(req({}), url), false);
});
