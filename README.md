# Spanish Practice

A daily Spanish practice app for travel in Mexico and Florida. This is
Phase 1 of the plan: flashcards with spaced repetition, the core word pack,
the essentials and getting-around phrase packs, audio from the phone's
built-in voices, a daily streak, a "cards due today" count, and a short-day
mode.

## Using it

- **Start session** (20 to 30 minutes): all cards due today plus your new
  cards for the day, then a listen-and-repeat speaking round.
- **Short day** (about 8 minutes): up to 20 cards and 3 new ones, then three
  phrases to say aloud. It counts toward the streak.
- Grade each card **Again / Hard / Good / Easy**; the app schedules it to
  return just before you would forget it. Keyboard: space to reveal, 1–4 to grade.
- A word's reverse card (English → Spanish) unlocks once you recognise it
  reliably (4-day interval).
- **Flag** any card you doubt; flagged cards are listed in Settings for checking.
- Progress is saved in the browser. Until sync arrives in Phase 2, use
  Settings → Download / Load progress to move it between devices.
- On a phone, use "Add to Home Screen" to get an app icon; it works offline.

## Content

Content lives in `content/<language>/` as plain text, one entry per line:

```
Spanish | English | optional note
```

`npm run build` turns it into JSON under `public/data/`. A new language is a
new folder with a `language.json` and one `.txt` file per pack; no code
changes. Ids come from the Spanish text, so editing a phrase resets its
progress.

All phrases still need a check against a dictionary and native-speaker audio.

## Development

```
npm install
npm test          # scheduler and content checks
npm run dev       # local server via wrangler
npm run deploy    # build, test, deploy to Cloudflare Workers (workers.dev)
```

`npm run build` also packs `public/` into `dist/worker.js`, a small Worker that
serves the files, which `wrangler deploy` uploads.
