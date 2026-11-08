import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parsePack, itemId } from "../scripts/build-data.mjs";

const meta = JSON.parse(readFileSync(new URL("../content/es-MX/language.json", import.meta.url)));

for (const pack of meta.packs) {
  test(`es-MX ${pack.id} parses with unique ids`, () => {
    const items = parsePack(readFileSync(new URL(`../content/es-MX/${pack.id}.txt`, import.meta.url), "utf8"), pack.id);
    assert.ok(items.length > 40);
    assert.equal(new Set(items.map((i) => i.id)).size, items.length);
  });
}

test("core pack has about 500 words", () => {
  const items = parsePack(readFileSync(new URL("../content/es-MX/core.txt", import.meta.url), "utf8"), "core");
  assert.ok(items.length >= 500, `${items.length}`);
});

test("ids keep accents so sí and si stay different", () => {
  assert.notEqual(itemId("sí"), itemId("si"));
  assert.equal(itemId("¿Dónde está el baño?"), "dónde-está-el-baño");
});

test("duplicates are rejected", () => {
  assert.throws(() => parsePack("hola | hi\nHola | hello", "x"), /duplicates/);
});
