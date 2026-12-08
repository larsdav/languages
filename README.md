# Spanish Practice

A daily Spanish practice app for travel in Mexico and Florida.

- **Phase 1:** flashcards with spaced repetition, the core word pack, audio
  from the phone's built-in voices, a daily streak, a "cards due today" count,
  and a short-day mode.
- **Phase 2:** speech checking (say a phrase, see what the app heard), native-speed
  listening dialogues with questions and transcripts, fill-in-the-blank cards,
  sync between phone and computer, and the food-and-lodging and
  shopping-and-money packs.
- **Phase 3:** conversation practice in travel scenarios with a correction
  on every message, and the health-and-emergencies pack.
- **Phase 4:** eleven short grammar lessons with quick checks, the small-talk
  and Florida packs, and three more conversation scenes (family, travel
  plans, an AC repair call in Orlando). A second language is deferred.
- **Improvements:** conversation corrections become flashcards ("My mistakes"),
  missed spoken phrases come back the next day, a natural Cloudflare voice
  (cached in R2), a progress page, an offline phrasebook, trip mode, evening
  reminder emails, and nightly backups.

## Using it

- **Start session** (20 to 30 minutes): up to 10 minutes of flashcards, five
  phrases to say aloud, then one listening dialogue.
- **Short day** (about 8 minutes): up to 5 minutes of cards with 3 new ones,
  then two phrases aloud. It counts toward the streak.
- **Refreshing keeps your place**: the plain screens (Word packs, Settings, Conversation, Grammar and an open grammar
  lesson, Phrasebook, Progress, Levels) are kept in the address (`#grammar`, `#lesson/ser-estar`), so a refresh stays
  on them. Home is the bare address. Practice sessions (cards, speaking, listening, conversation, the level check) are
  never restored: a refresh in the middle of one goes Home. An unknown address or lesson opens Home.
- **Conversation**: pick a scene (taquería, directions, hotel, market, taxi,
  pharmacy, lost luggage, a Miami neighbor), then type or say your messages.
  Each one gets a correction ("Better: …" with a short reason) and the
  partner replies in simple Spanish with English on tap. Full sessions end
  with one when you're signed in.
- **How forms report problems**: the app has few forms (the conversation
  box, the trip date, loading a progress file, the test-email button), and they
  all work the same way. A required field is marked `*` with a note saying so
  before anything is pressed. Pressing Send or Load with a problem sends
  nothing, shows a plain sentence under the field, outlines it, and puts the
  cursor there; the message goes as soon as the field is fixed. If the server
  refuses, its reason is shown in words next to the form and what you typed
  stays in the box. Screen readers hear it: the field is `aria-invalid`, points
  at its message with `aria-describedby`, and the message is `role="alert"`.
  Settings that save when changed (selects, toggles, the slider) cannot be
  invalid, so they have no such checks.
- **Levels**: five steps, shown on the home screen and on a Levels page that
  lists what each one adds. A level opens when enough forward cards are known
  well (a four-day interval: 40, 120, 250, 450) and you pass a two-minute,
  eight-question check (six right). You can step back down from the Levels
  page or pick any level in Settings.
  1. *Starter*: pick each meaning from three choices; up to 6 new cards a
     day; three- and four-line dialogues, slow, with the text; conversations
     where you choose your reply from three (these work without sign-in).
  2. *Beginner*: recall from memory; up to 8 new cards; full dialogues, slow,
     with the text; conversations with suggested replies to tap.
  3. *Elementary*: your full new-card setting; dialogues without the text;
     you write your own replies.
  4. *Intermediate*: near-native speed; harder scenes.
  5. *Advanced*: native speed; the partner speaks naturally.

  Every conversation scene, listening dialogue and grammar lesson has a
  `level`; sessions and the "next lesson" suggestion only use ones at or below
  yours, and the rest are listed under "Coming up".
- **Taught before asked**: a new phrase is first shown with its meaning and
  audio ("Got it"), then comes back as a question a few cards later.
- **Lesson order**: new phrases come from one pack at a time (Essentials
  first, then down the Word packs list, or the trip's packs in trip mode),
  mixed with core words. A conversation scene or listening dialogue is only
  picked for a session once you've studied eight phrases from the part of a
  pack it uses, so the first sessions are cards and speaking only, then
  greetings, and ordering tacos waits for the restaurant phrases. Scenes that
  aren't ready are listed under "Coming up" and can still be started by hand.
- **Phrasebook**: search every phrase in English or Spanish, offline.
- **Progress**: minutes per day, total hours, and a projection toward the
  plan's milestones (150 to 200 hours for travel conversation).
- **Trip mode** (Settings): pick Mexico or Florida and a date; for the 90 days
  before it, new cards come from that place's packs first.
- **My mistakes**: every correction from a conversation becomes a card, with
  the reason and what you said. Remove any of them under Word packs.
- **Grammar**: eleven three-minute lessons (gender, ser and estar, present
  tense, key irregular verbs, questions, gustar, ir a, tú and usted, por and
  para, a first look at the past), each ending in a three-question check. The
  home screen suggests the next one.
- **Listening**: one dialogue at native speed, comprehension questions,
  then the transcript with line-by-line audio.
- Grade each card **Again / Hard / Good / Easy**; the app schedules it to
  return just before you would forget it. Keyboard: space to reveal, 1–4 to grade.
- A word's reverse card (English → Spanish), and for phrases a
  fill-in-the-blank card, unlocks once you recognise it reliably (4-day
  interval). On reverse and fill-in cards you can tap **Say it** to check
  your pronunciation.
- **Flag** any card you doubt; flagged cards are listed in Settings for checking.
- Progress is saved in the browser and, once signed in, synced through a
  Durable Object keyed by your sign-in email. Each card keeps the newest
  review from any device. The server checks what a device sends before keeping it (only the app's own
  fields, each record small; `src/store.js`), and progress too big for one
  stored value (about 2 MB) is kept in parts, so a long history can't make
  sync fail.
- On a phone, use "Add to Home Screen" to get an app icon; it works offline.

## Content

Phrase and word packs live in `content/<language>/` as plain text, one entry per line:

```
Spanish | English | optional note
```

`npm run build` turns it into JSON under `public/data/`. A new language is a
new folder with a `language.json` and one `.txt` file per pack; no code
changes. Ids come from the Spanish text, so editing a phrase resets its
progress.

The core pack lists its sections under `mix` in `language.json`; the build
deals the words out one section at a time in that order, so the first cards
are a mix of food, numbers, verbs and little words rather than 75 little
words in a row. Ids are unchanged, so progress is kept.

A level 1 scenario needs a `guided` script: steps with three `options`, the
index of the right `answer`, and the partner's `reply`.

Each conversation scenario and listening dialogue has a `needs` field,
`"pack"` or `"pack/Section"` (a `## Section` heading in the pack file), naming
the phrases it builds on; the build fails if it points at nothing.

Listening dialogues are in `content/<language>/listening.json` and grammar
lessons in `content/<language>/grammar.json`.

A first review pass and what still needs a native speaker are in
`docs/content-review.md`.

## Sign-in and paid services

The `/api/*` routes (sync and speech-to-text) only answer requests carrying a
valid Cloudflare Access token for `ACCESS_TEAM_DOMAIN` whose email is in the
`ACCESS_EMAILS` secret and whose audience is one of `ACCESS_AUD` (the Access application's AUD tag, and Home's, comma separated: a variable in
`wrangler.jsonc`; without it the API refuses everyone). Requests that change something must also come from the app's
own pages (same `Origin`), and every reply carries a Content-Security-Policy and the other security headers.
Without Access in front of the app they return 401, and the app falls back to
on-device progress and self-checked speaking.

Speech-to-text uses Workers AI Whisper (`@cf/openai/whisper-large-v3-turbo`,
about $0.0005 per audio minute). Recordings are capped at about 30 seconds and
`STT_DAILY_LIMIT` calls per person per day.

Conversations (`/api/chat`) use two jobs, each with a swappable model:
the partner's reply runs on Workers AI (`CHAT_MODEL`), and corrections run on
Claude (`CORRECTION_MODEL`, default `claude-opus-5-5` at low effort, with
Anthropic's server-side fallback on) when the `ANTHROPIC_API_KEY` secret is
set, otherwise on `CHAT_MODEL` too. Claude may write at most 1,024 tokens for one
correction, thinking included (`CORRECTION_MAX_TOKENS` in `src/chat.js`: the answer
is four short fields, about 350 tokens at the very most). A failed Claude call, or
one cut off at that limit, falls back to Workers AI. `CHAT_DAILY_LIMIT` caps turns
per person per day. Scenarios live
in `content/<language>/scenarios.json`; the server reads them from the
bundle, so the browser cannot change a scenario's prompt.

Audio uses the device's voice, or (default when signed in) Deepgram Aura-2
Spanish on Workers AI through `/api/tts`. Each phrase is generated once per
voice (about $0.03 per 1,000 characters), stored in the `languages-data` R2
bucket, and cached by the browser for offline use. New generations are capped per
person per day both by count (`TTS_DAILY_LIMIT`, 1,500) and by characters
(`TTS_CHARS_DAILY_LIMIT`, 60,000, about $1.80), since the voice is billed by the
character: every phrase in the app in both voices is about 35,000 characters, and a
day of spoken conversation replies about 22,000 more. A phrase is refused (and the
device's voice used) when either would be passed; a refused phrase takes nothing.
A cached phrase costs nothing and counts toward neither.

The `*_DAILY_LIMIT` variables are read by `src/limits.js`: a value that is missing,
empty or not a whole number (a typo such as `40o`) falls back to its default there,
never to "no limit"; `0` turns that feature off. The counters live in each person's
Durable Object and are checked and taken in one step, so two requests at once
cannot both take the last of a limit.

A cron trigger runs every hour. At 01:00 UTC it backs up each allowed user's
progress in every language to R2 (`backups/<hash>/<lang>/<date>.json`, last 30
kept). Every hour it emails a reminder through Cloudflare Email Routing to the
people who chose that hour (Settings → Daily reminder; 7 pm in `TIME_ZONE` by
default) and haven't practiced any language that day, unless they turned
reminders off. One missed day a week is forgiven (a grace day): the streak
carries on if you practice the day after, and that day's reminder says so. The sender is
`EMAIL_FROM`; each recipient must be a verified destination address in Email
Routing.

For local development put `DEV_USER=you@example.com` (and optionally
`STT_MOCK=some text`, `CHAT_MOCK=1`) in `.dev.vars`; the bypass only works on localhost.

## Inside Home

The app also opens inside Home (`larsdav/home`), at `https://home.therealdavidlarsen.workers.dev/spanish/`. Home
forwards `/spanish/…` to this Worker over a service binding with `/spanish` taken off and the origin kept, so the API
and its checks don't change. Every address the app uses is relative, so it works at either address. The service worker
takes its API paths from its scope, and clears only its own `lp-` caches, because Home's apps share one origin (and so
one cache storage). The install manifest has no `id`, so its identity follows `start_url` and differs between the two
addresses. A sign-in through Home carries Home's Access audience, so Home's tag must be added to `ACCESS_AUD` (after
the Access application exists) before the app works there. Reminder emails link to the app's own address (`APP_URL`), not to Home.

## Development

```
npm install
npm test          # scheduler, content, sync, form-rule and sign-in checks
npm run dev       # local server via wrangler
npm run e2e       # browser test of the main flows against wrangler dev with mocks
npm run deploy    # manual deploy: build, test, deploy to Cloudflare Workers
```

A new form uses `public/js/forms.js` and nothing else: put the rule in it as a
pure function (the exact sentence is tested in `test/forms.test.mjs`), show it
with `showError`, clear it with `clearError` on `input`, and send the cursor
to `focusFirst`. Server refusals go through `explainFailure`, never a raw
status or code. Messages are plain English for a learner.

## Deploys

`main` is the production branch. Every push to `main` deploys automatically
through Cloudflare Workers Builds: it runs `npm run build && npm test`, and
only if that passes, `npx wrangler deploy`. Build logs are in the Cloudflare
dashboard under Workers & Pages → languages → Deployments. Secrets such as
`ACCESS_EMAILS` live on the Worker and survive deploys.

`npm run build` also packs `public/` into `dist/assets.js`, which
`src/worker.js` serves alongside the API.
