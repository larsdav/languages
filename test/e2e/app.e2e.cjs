// Browser test of the main flows against `wrangler dev` with mocks.
// Run: npm run e2e  (starts wrangler dev with DEV_USER, STT_MOCK and CHAT_MOCK)
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const BASE = process.env.E2E_URL || "http://localhost:8787";
const SHOTS = process.env.E2E_SHOTS || "";

(async () => {
  const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["microphone"] });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const shot = (name) => SHOTS && p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  const step = (name) => console.log("✓", name);

  await p.goto(BASE);
  await p.waitForSelector(".sync.on");
  step("signed in and synced");

  // Settings: device voice for the test, a trip, reminders.
  await p.click("[data-go=settings]");
  await p.selectOption("#voiceSource", "device");
  await p.selectOption("#tripPlace", "mexico");
  const soon = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
  await p.fill("#tripDate", soon);
  await p.dispatchEvent("#tripDate", "change");
  await p.click("#testReminder");
  await p.waitForFunction(() => /Sent|Couldn't/.test(document.getElementById("reminderStatus").textContent));
  console.log("  reminder:", (await p.textContent("#reminderStatus")).trim());
  await shot("settings");
  step("settings");

  // Home shows the trip; a short session works.
  await p.click("[data-go=home]");
  assert.match(await p.textContent(".note.trip"), /Trip to Mexico in (19|20) days/);
  assert.match(await p.textContent("main"), /Level: Beginner/);
  await p.click("[data-start=short]");
  // A new phrase is taught (both sides shown) before it is asked.
  await p.waitForSelector("#gotIt");
  assert.match(await p.textContent(".card.learn"), /Hello/);
  let taught = 0;
  while ((await p.$("#reveal")) || (await p.$("#gotIt"))) {
    const tag = await p.textContent(".card .tags");
    assert.ok(!/Florida|Small talk/.test(tag), `trip mode should focus on Mexico packs, got ${tag}`);
    if (await p.$("#gotIt")) {
      taught += 1;
      await p.click("#gotIt");
      continue;
    }
    await p.click("#reveal");
    await p.click('[data-grade="2"]');
  }
  assert.equal(taught, 3, "a short day teaches three new cards");
  while (await p.$("#next")) await p.click("#next");
  await p.waitForSelector(".done");
  step("short session with trip focus");

  // Conversation: a correction lands in My mistakes.
  await p.click("[data-go=home]");
  await p.click("[data-go=talks]");
  assert.match(await p.textContent('[data-start="talk:taqueria"]'), /Opens after 8 more phrases from Food and lodging/);
  await p.click('[data-start="talk:taqueria"]');
  await p.fill("#talkInput", "Yo quiero dos taco");
  await p.click("#send");
  await p.waitForSelector("text=Added to My mistakes");
  assert.match(await p.textContent(".suggest"), /No, gracias/, "beginners get suggested replies");
  await p.click("#endTalk");
  await p.click("[data-go=home]");
  await p.click("[data-go=packs]");
  assert.match(await p.textContent("main"), /My mistakes \(1\)/);
  step("correction saved as a card");

  // Phrasebook search.
  await p.click("[data-go=home]");
  await p.click("[data-go=phrasebook]");
  await p.fill("#pbSearch", "bano");
  await p.waitForSelector(".pb li");
  assert.match(await p.textContent(".pb"), /baño/);
  await shot("phrasebook");
  step("phrasebook");

  // Progress page.
  await p.click("[data-go=home]");
  await p.click("[data-go=progress]");
  assert.match(await p.textContent("main"), /hours practiced/);
  assert.match(await p.textContent("main"), /1 card from your own mistakes/);
  await shot("progress");
  step("progress");

  // Grammar lesson.
  await p.click("[data-go=home]");
  await p.click(".next-lesson");
  await p.click("#startQuiz");
  for (let i = 0; i < 3; i++) {
    await p.click('[data-opt="0"]');
    await p.click("#nextQ");
  }
  assert.match(await p.textContent("main"), /right/);
  step("grammar lesson");

  assert.deepEqual(errors, []);
  await browser.close();
  console.log("all e2e checks passed");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
