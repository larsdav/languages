import test from "node:test";
import assert from "node:assert/strict";
import { validateMessage, validateTrip, validateProgressFile, validateProgressText, explainFailure } from "../public/js/forms.js";

test("a message must have something in it", () => {
  assert.equal(validateMessage(""), "Write something to send.");
  assert.equal(validateMessage("   \n\t "), "Write something to send.");
  assert.equal(validateMessage(undefined), "Write something to send.");
  assert.equal(validateMessage(" Hola "), null);
});

test("a trip date needs a place and must not have passed", () => {
  const today = 20000; // 2024-10-04
  assert.equal(validateTrip({ place: "", date: "2030-01-01" }, today), "Choose where you're going, or clear the date.");
  assert.equal(validateTrip({ place: "mexico", date: "2024-10-03" }, today), "Pick a date that hasn't passed.");
  assert.equal(validateTrip({ place: "mexico", date: "2024-02-31" }, today), "Pick a date that hasn't passed.");
  assert.equal(validateTrip({ place: "mexico", date: "soon" }, today), "Pick a date that hasn't passed.");
  assert.equal(validateTrip({ place: "mexico", date: "2024-10-04" }, today), null, "today is fine");
  assert.equal(validateTrip({ place: "florida", date: "2030-01-01" }, today), null);
  assert.equal(validateTrip({ place: "mexico", date: "" }, today), null, "a place with no date is allowed");
  assert.equal(validateTrip({ place: "", date: "" }, today), null, "no trip is allowed");
});

test("a progress file must be JSON, for this language, with cards", () => {
  const wrong = "That isn't a progress file for Spanish. Choose one you downloaded here.";
  assert.equal(validateProgressFile({ lang: "es-MX", progress: { cards: {} } }, "es-MX", "Spanish"), null);
  assert.equal(validateProgressFile({ lang: "fr-FR", progress: { cards: {} } }, "es-MX", "Spanish"), wrong);
  assert.equal(validateProgressFile({ lang: "es-MX", progress: {} }, "es-MX", "Spanish"), wrong);
  assert.equal(validateProgressFile(null, "es-MX", "Spanish"), wrong);
  assert.equal(validateProgressFile([], "es-MX", "Spanish"), wrong);
  assert.equal(validateProgressText("not json {", "es-MX", "Spanish"), "That file isn't a progress backup.");
  assert.equal(validateProgressText('{"lang":"es-MX","progress":{"cards":{}}}', "es-MX", "Spanish"), null);
  assert.equal(validateProgressText('{"lang":"es-MX"}', "es-MX", "Spanish"), wrong);
});

test("server failures are explained without codes", () => {
  const signin = "Your sign-in expired. Reload the page to sign in again.";
  const service = "The service had a problem. Try again in a moment.";
  assert.equal(explainFailure({ status: 429 }), "You've used today's conversation allowance. It comes back tomorrow.");
  assert.equal(explainFailure({ status: 401 }), signin);
  assert.equal(explainFailure({ status: 403 }), signin);
  assert.equal(explainFailure({ status: 400, error: "bad messages" }), "That message couldn't be sent. Check it and try again.");
  assert.equal(explainFailure({ status: 404, error: "unknown scenario" }), "That conversation isn't available any more. Go back and pick another.");
  assert.equal(explainFailure({ status: 413 }), "That was too long to send. Shorten it and try again.");
  assert.equal(explainFailure({ status: 501, error: "email not set up" }), "Email isn't set up for this app yet.");
  assert.equal(explainFailure({ status: 502 }), service);
  assert.equal(explainFailure({ status: 500 }), service);
  assert.equal(explainFailure({ offline: true }), "You're offline. Your message is kept; send it when you're back.");
  assert.equal(explainFailure({ status: 0 }), "Couldn't reach the app. Check your connection and try again.");
  for (const status of [400, 404, 429, 500, 502]) assert.doesNotMatch(explainFailure({ status, error: "bad messages" }), /\b\d{3}\b|bad messages|JSON/);
});
