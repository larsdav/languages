# Spanish Practice

A daily Spanish practice app for travel in Mexico and Florida.

- **Phase 1:** flashcards with spaced repetition, the core word pack, audio
  from the phone's built-in voices, a daily streak, a "cards due today" count,
  and a short-day mode.
- **Phase 2:** speech checking (say a phrase, see what the app heard), native-speed
  listening dialogues with questions and transcripts, fill-in-the-blank cards,
  sync between phone and computer, and the food-and-lodging and
  shopping-and-money packs.

## Using it

- **Start session** (20 to 30 minutes): up to 10 minutes of flashcards, five
  phrases to say aloud, then one listening dialogue.
- **Short day** (about 8 minutes): up to 5 minutes of cards with 3 new ones,
  then two phrases aloud. It counts toward the streak.
- **Listening only**: one dialogue at native speed, comprehension questions,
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
  review from any device.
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

Listening dialogues are in `content/<language>/listening.json`.

All phrases still need a check against a dictionary and native-speaker audio.

## Sign-in and paid services

The `/api/*` routes (sync and speech-to-text) only answer requests carrying a
valid Cloudflare Access token for `ACCESS_TEAM_DOMAIN` whose email is in the
`ACCESS_EMAILS` secret (and whose audience matches `ACCESS_AUD`, if set).
Without Access in front of the app they return 401, and the app falls back to
on-device progress and self-checked speaking.

Speech-to-text uses Workers AI Whisper (`@cf/openai/whisper-large-v3-turbo`,
about $0.0005 per audio minute). Recordings are capped at about 30 seconds and
`STT_DAILY_LIMIT` calls per person per day.

For local development put `DEV_USER=you@example.com` (and optionally
`STT_MOCK=some text`) in `.dev.vars`; the bypass only works on localhost.

## Development

```
npm install
npm test          # scheduler, content, sync and sign-in checks
npm run dev       # local server via wrangler
npm run deploy    # manual deploy: build, test, deploy to Cloudflare Workers
```

## Deploys

`main` is the production branch. Every push to `main` deploys automatically
through Cloudflare Workers Builds: it runs `npm run build && npm test`, and
only if that passes, `npx wrangler deploy`. Build logs are in the Cloudflare
dashboard under Workers & Pages → languages → Deployments. Secrets such as
`ACCESS_EMAILS` live on the Worker and survive deploys.

`npm run build` also packs `public/` into `dist/assets.js`, which
`src/worker.js` serves alongside the API.
