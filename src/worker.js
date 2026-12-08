import { DurableObject } from "cloudflare:workers";
import { FILES } from "../dist/assets.js";
import { mergeInto, loadProgress, takeCall, takeQuota, MAX_BODY_CHARS } from "./store.js";
import { dailyLimit } from "./limits.js";
import { accessEmail, sameOrigin } from "./access.js";
import { chatTurn, cleanHistory, styleFor } from "./chat.js";
import { runNightly, sendReminder, localDayNumber, latestPracticed } from "./nightly.js";

const STT_MODEL = "@cf/openai/whisper-large-v3-turbo";
const MAX_AUDIO_BYTES = 1_500_000; // about 30 seconds of compressed speech
const LANG_RE = /^[a-z]{2}(-[A-Z]{2})?$/;
const TTS_MODEL = "@cf/deepgram/aura-2-es";
export const TTS_VOICES = ["aquila", "selena", "estrella", "javier", "sirio", "nestor", "carina", "celeste", "alvaro", "diana"];
const MAX_TTS_CHARS = 300;

// One store per signed-in person, holding progress for each language (see src/store.js).
export class ProgressStore extends DurableObject {
  // Returns the merged progress, null when what was sent isn't progress, or { tooLarge: true }.
  async merge(lang, incoming) {
    try {
      return await mergeInto(this.ctx.storage, lang, incoming);
    } catch (err) {
      if (err instanceof RangeError) return { tooLarge: true };
      throw err;
    }
  }

  async get(lang) {
    return loadProgress(this.ctx.storage, lang);
  }

  async takeCall(kind, day, limit) {
    return takeCall(this.ctx.storage, kind, day, limit);
  }

  // A new voice phrase: one call and its characters, both taken or neither.
  async takeVoice(day, chars, callLimit, charLimit) {
    return takeQuota(this.ctx.storage, day, [
      { kind: "tts", limit: callLimit, amount: 1 },
      { kind: "tts-chars", limit: charLimit, amount: chars },
    ]);
  }
}

// Sent with every reply. Scripts, styles, audio and requests only from this site; no framing.
// Inline style attributes are allowed (the progress bars use them); inline scripts are not.
const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "media-src 'self' blob:",
  "connect-src 'self'", "manifest-src 'self'", "worker-src 'self'", "font-src 'self'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join("; ");
const SECURITY_HEADERS = {
  "content-security-policy": CSP,
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "same-origin",
  "strict-transport-security": "max-age=31536000",
  "permissions-policy": "microphone=(self), camera=(), geolocation=()",
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...SECURITY_HEADERS } });

function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// The app's languages as the hourly job needs them: the code, and a short name for emails ("Spanish (Mexico)" -> "Spanish").
function appLanguages() {
  const all = JSON.parse(FILES["/data/languages.json"].body).languages;
  return all.map((l) => ({ code: l.code, name: String(l.name || l.code).replace(/\s*\(.*\)\s*$/, "") }));
}

async function user(request, env) {
  // Local development only: wrangler dev with DEV_USER in .dev.vars.
  if (env.DEV_USER && new URL(request.url).hostname === "localhost") return env.DEV_USER;
  return accessEmail(request, env);
}

async function api(request, env, url) {
  const email = await user(request, env);
  if (!email) return json({ error: "sign-in required" }, 401);
  if (request.method !== "GET" && request.method !== "HEAD" && !sameOrigin(request, url)) return json({ error: "request did not come from this app" }, 403);
  const store = env.PROGRESS.get(env.PROGRESS.idFromName(email));

  if (url.pathname === "/api/me") return json({ email });

  // Natural-voice audio, generated once per phrase and voice, then kept in R2.
  if (url.pathname === "/api/tts" && request.method === "GET") {
    const text = (url.searchParams.get("text") || "").replace(/…/g, ", ").trim();
    const voice = url.searchParams.get("voice") || TTS_VOICES[0];
    if (!text || text.length > MAX_TTS_CHARS) return json({ error: "bad text" }, 400);
    if (!TTS_VOICES.includes(voice)) return json({ error: "bad voice" }, 400);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    const key = `tts/${voice}/${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}.mp3`;
    const audioHeaders = { "content-type": "audio/mpeg", "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff" };
    const cached = await env.DATA.get(key);
    if (cached) return new Response(cached.body, { headers: audioHeaders });
    const day = new Date().toISOString().slice(0, 10);
    if (!(await store.takeVoice(day, text.length, dailyLimit(env, "TTS_DAILY_LIMIT"), dailyLimit(env, "TTS_CHARS_DAILY_LIMIT")))) {
      return json({ error: "daily voice limit reached" }, 429);
    }
    const out = await env.AI.run(TTS_MODEL, { text, speaker: voice, encoding: "mp3" });
    const bytes = new Uint8Array(await new Response(out?.audio ? Uint8Array.from(atob(out.audio), (c) => c.charCodeAt(0)) : out).arrayBuffer());
    if (!bytes.length) return json({ error: "no audio" }, 502);
    await env.DATA.put(key, bytes, { httpMetadata: { contentType: "audio/mpeg" } });
    return new Response(bytes, { headers: audioHeaders });
  }

  // Sends the reminder email now, so the learner can check it arrives.
  if (url.pathname === "/api/reminder-test" && request.method === "POST") {
    if (!env.EMAIL || !env.EMAIL_FROM) return json({ error: "email not set up" }, 501);
    const today = localDayNumber(new Date(), env.TIME_ZONE || "America/Chicago");
    try {
      const list = [];
      for (const l of appLanguages()) list.push({ lang: l.code, name: l.name, progress: await store.get(l.code) });
      const pick = latestPracticed(list) || { progress: null, name: appLanguages()[0].name };
      await sendReminder(env, email, pick.progress, today, pick.name);
      return json({ sent: true, to: email });
    } catch (err) {
      console.error("reminder-test", err?.message);
      return json({ error: "send failed", detail: String(err?.message || err).slice(0, 200) }, 502);
    }
  }

  if (url.pathname === "/api/progress") {
    const lang = url.searchParams.get("lang") || "";
    if (!LANG_RE.test(lang)) return json({ error: "bad lang" }, 400);
    if (request.method === "GET") return json({ progress: await store.get(lang) });
    if (request.method === "PUT") {
      const text = await request.text();
      if (text.length > MAX_BODY_CHARS) return json({ error: "too large" }, 413);
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        return json({ error: "bad json" }, 400);
      }
      if (!body?.progress?.cards) return json({ error: "missing progress" }, 400);
      const merged = await store.merge(lang, body.progress);
      if (!merged) return json({ error: "missing progress" }, 400);
      if (merged.tooLarge) return json({ error: "too large" }, 413);
      return json({ progress: merged });
    }
    return json({ error: "method not allowed" }, 405);
  }

  if (url.pathname === "/api/stt" && request.method === "POST") {
    const audio = new Uint8Array(await request.arrayBuffer());
    if (!audio.length) return json({ error: "no audio" }, 400);
    if (audio.length > MAX_AUDIO_BYTES) return json({ error: "recording too long" }, 413);
    const day = new Date().toISOString().slice(0, 10);
    if (!(await store.takeCall("stt", day, dailyLimit(env, "STT_DAILY_LIMIT")))) {
      return json({ error: "daily speech limit reached" }, 429);
    }
    if (env.STT_MOCK) return json({ text: env.STT_MOCK });
    const language = (url.searchParams.get("lang") || "es").slice(0, 2);
    const out = await env.AI.run(STT_MODEL, { audio: toBase64(audio), language, task: "transcribe", vad_filter: true });
    return json({ text: (out?.text || "").trim() });
  }

  if (url.pathname === "/api/chat" && request.method === "POST") {
    let body;
    try {
      body = JSON.parse((await request.text()).slice(0, 50_000));
    } catch {
      return json({ error: "bad json" }, 400);
    }
    const lang = String(body?.lang || "");
    if (!LANG_RE.test(lang)) return json({ error: "bad lang" }, 400);
    const file = FILES[`/data/${lang}/scenarios.json`];
    const scenario = file && JSON.parse(file.body).scenarios.find((s) => s.id === body.scenarioId);
    if (!scenario) return json({ error: "unknown scenario" }, 404);
    const history = cleanHistory(body.messages);
    if (!history) return json({ error: "bad messages" }, 400);
    const day = new Date().toISOString().slice(0, 10);
    if (!(await store.takeCall("chat", day, dailyLimit(env, "CHAT_DAILY_LIMIT")))) {
      return json({ error: "daily conversation limit reached" }, 429);
    }
    const out = await chatTurn(env, scenario, history, styleFor([1, 2, 3, 4, 5].includes(body.level) ? body.level : 3));
    if (!out.reply) return json({ error: "no reply" }, 502);
    return json(out);
  }

  return json({ error: "not found" }, 404);
}

const decoded = new Map();
function staticFile(url, method) {
  let path = url.pathname === "/" ? "/index.html" : url.pathname;
  let f = FILES[path];
  if (!f) {
    path = "/index.html";
    f = FILES[path];
  }
  let body = f.body;
  if (!f.text) {
    if (!decoded.has(path)) decoded.set(path, Uint8Array.from(atob(f.body), (c) => c.charCodeAt(0)));
    body = decoded.get(path);
  }
  return new Response(method === "HEAD" ? null : body, {
    headers: {
      "content-type": f.type,
      "cache-control": f.type.startsWith("image/") ? "public, max-age=86400" : "no-cache",
      ...SECURITY_HEADERS,
    },
  });
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runNightly(env, new Date(controller.scheduledTime), appLanguages()));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        return await api(request, env, url);
      } catch (err) {
        console.error(err);
        return json({ error: "server error" }, 500);
      }
    }
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    return staticFile(url, request.method);
  },
};
