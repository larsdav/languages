# Spanish Practice

A daily Spanish practice app for David's travel in Mexico and Florida: flashcards with spaced repetition, speaking,
listening, conversation practice and grammar. One Cloudflare Worker (plain JavaScript, no framework) serving the app
from memory, with a Durable Object per learner for sync, Workers AI, Claude for corrections, R2, Email Routing and an
hourly cron. `README.md` is the full reference; read the section you touch.

## Commands

- `.agents/check.sh`: every script parses, `npm run build` (content to JSON, then the Worker bundle), `npm test`
  (unit tests). A few seconds, no network.
- One test file: `node --test test/srs.test.mjs`.
- **A UI change:** `npm run e2e` starts `wrangler dev` with mocks (no sign-in, AI or network) and drives the main
  flows in Chromium at phone size, about a minute (needs Playwright with Chromium installed; not a dependency). `E2E_SHOTS=<dir>` saves screenshots. It writes `.dev.vars` for
  the run; check it is empty or gone afterwards.

## Layout

- `src/worker.js`: routes, the `ProgressStore` Durable Object. `src/store.js`: what sync keeps and its guards.
  `src/access.js`: the Access check. `src/limits.js`: the daily AI limits. `src/chat.js`: conversation partner and corrections. `src/nightly.js`: the hourly
  cron (backups, reminders).
- `public/`: the app (`index.html`, `styles.css`, `sw.js`, `js/`: `srs.js` scheduling, `sync.js`, `speech.js`, ...). `kit.css` is the
  shared design kit, copied from larsdav/home (`public/_home/kit/`, README "Using the kit"): never edit it here;
  `styles.css` adds only what it lacks.
- `content/<language>/`: the word packs (`Spanish | English | note`), `language.json`, scenarios, listening and
  grammar. `npm run build` turns them into `public/data/` (committed: rebuild and commit it with any content change,
  never edit it by hand) and bundles `public/` into `dist/assets.js` (git-ignored).
- `docs/content-review.md`: what still needs a native speaker. `test/`: `node:test`; `test/e2e/` the browser test.

## Rules

- **Every push to `main` deploys to production** through Workers Builds (build and tests, then deploy). Work on a
  branch and open a pull request into `main`; CI (`.github/workflows/test.yml`) must be green. GitHub's default
  branch, `ccr-5e05b020-ot79gg`, is older than `main`: never base work on it or push to it. Never deploy
  (`npm run deploy`), run anything `--remote` or change secrets.
- **Card ids come from the Spanish text**: editing a phrase resets its progress. Fix a phrase only when it is wrong,
  and say so in the pull request. A scenario or dialogue's `needs` must name a real pack or section (the build fails
  otherwise).
- Sync only keeps the app's own fields, each record small (`src/store.js`); a new field needs adding there, with a
  test.
- The AI limits (`STT_DAILY_LIMIT`, `CHAT_DAILY_LIMIT`, `TTS_DAILY_LIMIT`, `TTS_CHARS_DAILY_LIMIT` in `wrangler.jsonc`,
  read through `src/limits.js` so a typo falls back to the default) cap spending; keep them. `/api/*` stays behind the Access check and same-origin writes.
- A behaviour change comes with a test that would have failed before it. Dates use `TIME_ZONE`; tests pass them in.
- **Update `README.md` in the same change** when behaviour, content format, a route or a setting changes.
- No new dependencies without asking.
- Style: match the file. Plain modern JavaScript (ES modules), a comment at the top of each file saying what it is
  for. Commit subjects say what changes for the learner, e.g. "Teach phrases before asking for them".

<!-- factory:start (managed by the factory: install.sh rewrites this block; edit the rest of the file freely) -->
## How agents work here

This applies to any coding agent, whatever the model or tool.

- **Done means checked:** run `.agents/check.sh` before saying work is done. It must pass. Never weaken, skip or delete
  a check to get a pass. A pull request's acceptance criteria each carry their evidence, and only an independent
  review's word that one is met counts (`.github/pull_request_template.md`).
- **Never** push to a branch in `.agents/protected-branches` (open a pull request), run a command
  `.agents/blocked-commands` lists, or change a file `.agents/frozen-paths` freezes. Unsure about a command? Run
  `.agents/bin/guard.sh cmd "<command>"`: exit 2 means no. These are deliberate; don't work around them.
- **New clone:** run `git config core.hooksPath .agents/git-hooks` once, so commits and pushes are checked too.
- **Commit messages never name an AI model** (no "Claude Opus", "GPT-5", no `Co-Authored-By` trailer naming one); the
  commit-msg hook refuses them. "Claude Code" or a session link is fine.
- **Lessons** every app learnt about the platforms they share are in `.agents/lessons.md`: read it before planning.
- **Procedures**, in `.agents/workflows/`: `spec.md` turns an idea into an issue; `work-issue.md` takes an issue to a
  reviewed pull request; `review.md` is how to review a change you did not write; `retro.md` turns a mistake into a
  rule, a check or a test. Follow them when asked to do those things, in any words.
<!-- factory:end -->
