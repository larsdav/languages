// The daily limits on paid AI use, per learner, read from the Worker's variables (wrangler.jsonc).
// Each limit caps spending, so a setting that is missing, empty or not a whole number (a typo such as "40o")
// falls back to its default here: never to "no limit".

export const DAILY_LIMITS = {
  STT_DAILY_LIMIT: 400, // speech-to-text calls
  CHAT_DAILY_LIMIT: 150, // conversation turns (a partner reply and a correction each)
  TTS_DAILY_LIMIT: 1500, // new natural-voice phrases generated
  TTS_CHARS_DAILY_LIMIT: 60000, // characters of those phrases, which is what the voice is billed by
};

// The limit in force: the setting when it is a whole number of 0 or more (0 turns the feature off), else the default.
export function dailyLimit(env, name) {
  if (!(name in DAILY_LIMITS)) throw new Error(`unknown limit ${name}`);
  const raw = env?.[name];
  const n = typeof raw === "number" ? raw : typeof raw === "string" && /^\s*\d+\s*$/.test(raw) ? Number(raw) : NaN;
  return Number.isSafeInteger(n) && n >= 0 ? n : DAILY_LIMITS[name];
}
