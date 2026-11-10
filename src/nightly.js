// The hourly job. Once a day (01:00 UTC) it backs up everyone's progress in every language to R2. Every hour it
// emails a reminder to the people whose chosen reminder hour this is, if they haven't practiced any language today
// (unless they turned reminders off).
import { currentStreak, streakOnGrace } from "../public/js/srs.js";

const BACKUP_DAYS = 30;
export const BACKUP_UTC_HOUR = 1;
export const DEFAULT_REMINDER_HOUR = 19; // 7 pm in TIME_ZONE

export function localHour(date, timeZone) {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(date)) % 24;
}

// Of a person's progress in each language ([{ lang, name, progress }]), the one practiced most recently:
// its settings (reminders on or off, the hour) and streak are the ones the reminder goes by.
export function latestPracticed(list) {
  const have = list.filter((x) => x.progress);
  if (!have.length) return null;
  const day = (x) => x.progress.streak?.lastDay ?? -1;
  const set = (x) => x.progress.settings?.t || 0;
  return have.reduce((a, b) => (day(b) > day(a) || (day(b) === day(a) && set(b) > set(a)) ? b : a));
}
export const reminderHourOf = (progress) => {
  const h = progress?.settings?.reminderHour;
  return Number.isInteger(h) && h >= 0 && h <= 23 ? h : DEFAULT_REMINDER_HOUR;
};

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

export function reminderEmail({ from, to, progress, appUrl, today, language = "Spanish" }) {
  const streak = currentStreak(progress?.streak, today);
  const grace = streakOnGrace(progress?.streak, today); // missed yesterday: today is the last chance
  const subject = grace ? `Last day to keep your ${streak}-day ${language} streak` : streak > 0 ? `Keep your ${streak}-day ${language} streak going` : `Time for a little ${language}`;
  const body = [
    grace
      ? `You missed yesterday, so today is your grace day: practice today and your ${streak}-day streak carries on.`
      : streak > 0
        ? `You're on a ${streak}-day streak and haven't practiced yet today.`
        : `You haven't practiced ${language} yet today.`,
    "",
    "A short day takes about 8 minutes and keeps the streak alive:",
    appUrl,
    "",
    "¡Vamos!",
    "",
    "(Turn these reminders off in the app under Settings.)",
  ].join("\r\n");
  return { subject, body, raw: buildMime({ from, to, subject, body, name: `${language} Practice` }) };
}

function encodeHeader(s) {
  // RFC 2047 so accented characters survive in the subject.
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(s)))}?=`;
}

export function buildMime({ from, to, subject, body, name = "Spanish Practice" }) {
  const id = `<${crypto.randomUUID()}@${from.split("@")[1]}>`;
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(body))).replace(/.{76}/g, "$&\r\n");
  return [
    `From: ${name.replace(/[^\w ]/g, "")} <${from}>`,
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

export async function sendReminder(env, to, progress, today, language) {
  const from = env.EMAIL_FROM;
  const mail = reminderEmail({ from, to, progress, appUrl: env.APP_URL, today, language });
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

// langs: [{ code, name }] (the worker passes the app's languages). "name" is how the email calls the language.
export async function runNightly(env, now = new Date(), langs = [{ code: "es-MX", name: "Spanish" }]) {
  const emails = String(env.ACCESS_EMAILS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const tz = env.TIME_ZONE || "America/Chicago";
  const today = localDayNumber(now, tz);
  const hour = localHour(now, tz);
  const backupNow = now.getUTCHours() === BACKUP_UTC_HOUR;
  const dateStr = now.toISOString().slice(0, 10);
  const results = [];
  for (const email of emails) {
    const store = env.PROGRESS.get(env.PROGRESS.idFromName(email));
    const r = { email, backedUp: false, reminded: false };
    try {
      const list = [];
      for (const l of langs) list.push({ lang: l.code, name: l.name, progress: await store.get(l.code) });
      if (backupNow) {
        for (const x of list) {
          if (!x.progress) continue;
          await backup(env, email, x.lang, x.progress, dateStr);
          r.backedUp = true;
        }
      }
      // One reminder a day at most, whatever the number of languages: none if any of them was practiced today.
      const pick = latestPracticed(list);
      const practicedToday = list.some((x) => x.progress?.streak?.lastDay === today);
      if (env.EMAIL && env.EMAIL_FROM && pick && !practicedToday && hour === reminderHourOf(pick.progress) && needsReminder(pick.progress, today)) {
        await sendReminder(env, email, pick.progress, today, pick.name);
        r.reminded = true;
      }
    } catch (err) {
      r.error = String(err?.message || err);
      console.error("nightly", email, r.error);
    }
    results.push(r);
  }
  if (backupNow || results.some((r) => r.reminded || r.error)) console.log("nightly", JSON.stringify(results.map(({ backedUp, reminded, error }) => ({ backedUp, reminded, error }))));
  return results;
}
