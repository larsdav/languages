// The nightly job: back up everyone's progress to R2, and email a reminder
// to anyone who hasn't practiced today (unless they turned reminders off).

const BACKUP_DAYS = 30;

// Day number in the learner's time zone, matching the app's dayNumber().
export function localDayNumber(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return Math.floor(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / 86400000);
}

export async function emailKey(email) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.toLowerCase()));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
}

export function needsReminder(progress, today) {
  if (!progress) return false;
  if (progress.settings?.reminders === false) return false;
  return progress.streak?.lastDay !== today;
}

export function reminderEmail({ from, to, progress, appUrl, today }) {
  const streak = progress?.streak?.lastDay === today - 1 ? progress.streak.count : 0;
  const subject = streak > 0 ? `Keep your ${streak}-day Spanish streak going` : "Time for a little Spanish";
  const body = [
    streak > 0
      ? `You're on a ${streak}-day streak and haven't practiced yet today.`
      : "You haven't practiced Spanish yet today.",
    "",
    "A short day takes about 8 minutes and keeps the streak alive:",
    appUrl,
    "",
    "¡Vamos!",
    "",
    "(Turn these reminders off in the app under Settings.)",
  ].join("\r\n");
  return { subject, body, raw: buildMime({ from, to, subject, body }) };
}

function encodeHeader(s) {
  // RFC 2047 so accented characters survive in the subject.
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(s)))}?=`;
}

export function buildMime({ from, to, subject, body }) {
  const id = `<${crypto.randomUUID()}@${from.split("@")[1]}>`;
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(body))).replace(/.{76}/g, "$&\r\n");
  return [
    `From: Spanish Practice <${from}>`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    `Message-ID: ${id}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    encoded,
  ].join("\r\n");
}

export async function sendReminder(env, to, progress, today) {
  const from = env.EMAIL_FROM;
  const mail = reminderEmail({ from, to, progress, appUrl: env.APP_URL, today });
  // Loaded lazily so the rest of this file can be tested outside Workers.
  const EmailMessage = env.TEST_EMAIL_MESSAGE || (await import("cloudflare:email")).EmailMessage;
  await env.EMAIL.send(new EmailMessage(from, to, mail.raw));
  return mail;
}

async function backup(env, email, lang, progress, dateStr) {
  const key = await emailKey(email);
  const prefix = `backups/${key}/${lang}/`;
  await env.DATA.put(`${prefix}${dateStr}.json`, JSON.stringify(progress), {
    httpMetadata: { contentType: "application/json" },
  });
  const listed = await env.DATA.list({ prefix });
  const old = listed.objects
    .map((o) => o.key)
    .sort()
    .slice(0, -BACKUP_DAYS);
  if (old.length) await env.DATA.delete(old);
}

export async function runNightly(env, now = new Date()) {
  const emails = String(env.ACCESS_EMAILS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const tz = env.TIME_ZONE || "America/Chicago";
  const today = localDayNumber(now, tz);
  const dateStr = now.toISOString().slice(0, 10);
  const results = [];
  for (const email of emails) {
    const store = env.PROGRESS.get(env.PROGRESS.idFromName(email));
    const progress = await store.get("es-MX");
    const r = { email, backedUp: false, reminded: false };
    try {
      if (progress) {
        await backup(env, email, "es-MX", progress, dateStr);
        r.backedUp = true;
      }
      if (env.EMAIL && env.EMAIL_FROM && needsReminder(progress, today)) {
        await sendReminder(env, email, progress, today);
        r.reminded = true;
      }
    } catch (err) {
      r.error = String(err?.message || err);
      console.error("nightly", email, r.error);
    }
    results.push(r);
  }
  console.log("nightly", JSON.stringify(results.map(({ backedUp, reminded, error }) => ({ backedUp, reminded, error }))));
  return results;
}
