// A refresh keeps the plain screen (public/js/route.js): parsing the address and writing it.
import test from "node:test";
import assert from "node:assert/strict";
import { parseRoute, routeHash, SCREENS } from "../public/js/route.js";

const ids = ["ser-estar", "present-ar"];

test("every plain screen round-trips through the address", () => {
  for (const s of SCREENS) assert.deepEqual(parseRoute(routeHash(s), ids), { screen: s });
  assert.deepEqual(parseRoute(routeHash("lesson", "ser-estar"), ids), { screen: "lesson", id: "ser-estar" });
});

test("Home, unknown screens and unknown lessons open Home", () => {
  for (const h of ["", "#", undefined, "#nonsense", "#home", "#lesson/", "#lesson/gone", "#lesson/%E0%A4%A", "#<script>", "#cards", "#check"]) {
    assert.deepEqual(parseRoute(h, ids), { screen: "home" }, String(h));
  }
});

test("Home and practice screens write an empty address", () => {
  for (const s of ["home", "check", "cards", undefined]) assert.equal(routeHash(s), "");
  assert.equal(routeHash("lesson"), "");
});
