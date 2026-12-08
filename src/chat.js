// Conversation practice: a scenario partner replies in simple Spanish, and
// the learner's latest message gets a gentle correction.
//
// Jobs and models (swappable through Worker variables):
//   partner reply  -> Workers AI, CHAT_MODEL
//   correction     -> Claude (CORRECTION_MODEL) when ANTHROPIC_API_KEY is set,
//                     otherwise Workers AI with CHAT_MODEL
import Anthropic from "@anthropic-ai/sdk";

export const DEFAULT_CHAT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const DEFAULT_CORRECTION_MODEL = "claude-opus-5-5";
const MAX_TURNS = 24;
const MAX_CHARS = 400;
// The most Claude may write for one correction, its thinking included (the model always thinks a little, even at
// low effort). The answer is four short fields: a message of at most MAX_CHARS rewritten, its English, and one or
// two sentences, about 350 tokens at the very most and under 150 for a usual message; the rest is room for thinking
// on a long message with many mistakes. Cut off, the answer is not used and Workers AI writes the correction instead.
export const CORRECTION_MAX_TOKENS = 1024;

const REPLY_SCHEMA = {
  type: "object",
  properties: {
    es: { type: "string", description: "Your reply in Spanish" },
    en: { type: "string", description: "English translation of your reply" },
    goal_reached: { type: "boolean", description: "True once the learner has completed every part of the goal" },
  },
  required: ["es", "en", "goal_reached"],
  additionalProperties: false,
};

const FEEDBACK_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean", description: "True if the message is correct and natural enough that a native speaker would not change it" },
    corrected: { type: "string", description: "The learner's message rewritten as a native Mexican Spanish speaker would say it; identical to the original when ok is true" },
    explanation: { type: "string", description: "One or two short, kind sentences in English explaining the main fix; empty when ok is true" },
    english: { type: "string", description: "A natural English translation of the corrected message" },
  },
  required: ["ok", "corrected", "explanation", "english"],
  additionalProperties: false,
};

// Validates and trims what the browser sent. Returns null when unusable.
export function cleanHistory(messages) {
  if (!Array.isArray(messages) || !messages.length) return null;
  const out = messages
    .slice(-MAX_TURNS)
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.es === "string" && m.es.trim())
    .map((m) => ({ role: m.role, es: m.es.trim().slice(0, MAX_CHARS) }));
  if (!out.length || out[out.length - 1].role !== "user") return null;
  return out;
}

// The learner's level (1 to 5) picks one of three partner styles.
export const styleFor = (level) => (level <= 2 ? 1 : level <= 4 ? 2 : 3);

// How the partner speaks in each style (1 very simple with suggested replies, 2 simple, 3 natural).
const LEVEL_STYLE = {
  1: "The learner is an absolute beginner who knows only a few dozen phrases. Stay in character but reply in ONE short sentence of at most eight words, in the present tense, using only very common words, and usually end with a simple question that helps the learner move toward the goal.",
  2: "Stay in character and reply as that person would, in simple, natural Mexican Spanish (beginner level, A1 to A2).\nKeep each reply to one or two short sentences, and usually end with a question or a prompt that helps the learner move toward the goal.",
  3: "Stay in character and reply as that person would, in natural everyday Mexican Spanish (A2 to B1): normal vocabulary, past and future tenses where they fit, and the odd common idiom.\nKeep each reply to two or three sentences, and usually end with a question or a prompt that helps the learner move toward the goal.",
};

const SUGGESTIONS = {
  type: "array",
  description: "Two or three short things the learner could say next, each a few words long and different from the others",
  items: { type: "object", properties: { es: { type: "string" }, en: { type: "string" } }, required: ["es", "en"], additionalProperties: false },
};

export function replySchema(level) {
  if (level !== 1) return REPLY_SCHEMA;
  return { ...REPLY_SCHEMA, properties: { ...REPLY_SCHEMA.properties, suggestions: SUGGESTIONS }, required: [...REPLY_SCHEMA.required, "suggestions"] };
}

export function partnerSystemPrompt(s, level = 2) {
  return [
    `You are role-playing ${s.partner} in a Spanish-practice app for an English speaker learning Mexican Spanish for travel.`,
    `Scene: ${s.scene}`,
    `The learner's goal: ${s.goal}`,
    LEVEL_STYLE[level] || LEVEL_STYLE[2],
    "Do not correct the learner's Spanish; another part of the app does that. If they write in English or seem stuck, answer in simple Spanish that shows them the words they need.",
    "Set goal_reached to true only once the learner has done every part of the goal; then wrap up the scene politely.",
    level === 1
      ? "Reply with JSON only: es (your reply), en (its English translation), goal_reached, and suggestions: two or three very short replies the learner could give next to move toward the goal, each with es and en."
      : "Reply with JSON only: es (your reply), en (its English translation), goal_reached.",
  ].join("\n");
}

export function correctionPrompt(s, history) {
  const last = history[history.length - 1].es;
  const context = history
    .slice(-7, -1)
    .map((m) => `${m.role === "user" ? "Learner" : "Partner"}: ${m.es}`)
    .join("\n");
  return {
    system: [
      "You check one message written by an English speaker learning Mexican Spanish for travel, at a beginner level.",
      `They are practicing this scene: ${s.scene}`,
      "Judge only their latest message, in the context of the conversation.",
      "Set ok to true when a native Mexican Spanish speaker would accept it as is; ignore missing accents, capitalization and the opening ¿ or ¡ (mention a missing accent only if it changes the meaning).",
      "Otherwise give the corrected message as a native speaker would naturally say it in this situation, keeping the learner's meaning and staying close to their words, and explain the most important fix kindly in one or two short sentences of plain English.",
      "If they wrote in English, put the natural Spanish in corrected and set ok to false.",
      "Always give a natural English translation of the corrected message in english.",
    ].join("\n"),
    user: `${context ? `Conversation so far:\n${context}\n\n` : ""}Learner's latest message:\n${last}`,
  };
}

// Workers AI returns the parsed object, or a string that holds JSON.
export function readJson(result) {
  const r = result?.response ?? result;
  if (r && typeof r === "object") return r;
  if (typeof r !== "string") return null;
  try {
    return JSON.parse(r);
  } catch {
    const m = r.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      return JSON.parse(m[0]);
    } catch {
      return null;
    }
  }
}

async function workersAiJson(env, system, messages, schema, maxTokens) {
  const result = await env.AI.run(env.CHAT_MODEL || DEFAULT_CHAT_MODEL, {
    messages: [{ role: "system", content: system }, ...messages],
    response_format: { type: "json_schema", json_schema: schema },
    max_tokens: maxTokens,
  });
  return readJson(result);
}

async function partnerReply(env, s, history, level) {
  const messages = [
    { role: "assistant", content: JSON.stringify({ es: s.opener.es, en: s.opener.en, goal_reached: false }) },
    ...history.map((m) => (m.role === "user" ? { role: "user", content: m.es } : { role: "assistant", content: m.es })),
  ];
  const out = await workersAiJson(env, partnerSystemPrompt(s, level), messages, replySchema(level), level === 1 ? 450 : 300);
  if (!out || typeof out.es !== "string" || !out.es.trim()) return null;
  const reply = { es: out.es.trim(), en: String(out.en || "").trim(), goalReached: out.goal_reached === true };
  if (level === 1 && Array.isArray(out.suggestions)) {
    reply.suggestions = out.suggestions
      .filter((x) => x && typeof x.es === "string" && x.es.trim())
      .slice(0, 3)
      .map((x) => ({ es: x.es.trim().slice(0, MAX_CHARS), en: String(x.en || "").trim().slice(0, MAX_CHARS) }));
  }
  return reply;
}

async function claudeCorrection(env, prompt) {
  // TEST_FETCH lets tests check the request without calling the API.
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, ...(env.TEST_FETCH ? { fetch: env.TEST_FETCH } : {}) });
  const response = await client.beta.messages.create({
    model: env.CORRECTION_MODEL || DEFAULT_CORRECTION_MODEL,
    max_tokens: CORRECTION_MAX_TOKENS,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: { type: "json_schema", schema: FEEDBACK_SCHEMA } },
    system: prompt.system,
    messages: [{ role: "user", content: prompt.user }],
  });
  if (response.stop_reason === "refusal") return null;
  if (response.stop_reason === "max_tokens") {
    console.error("Claude correction cut off at max_tokens, falling back");
    return null;
  }
  const text = response.content.find((b) => b.type === "text");
  return text ? readJson(text.text) : null;
}

async function correction(env, s, history) {
  const prompt = correctionPrompt(s, history);
  let out = null;
  let source = "workers-ai";
  if (env.ANTHROPIC_API_KEY) {
    try {
      out = await claudeCorrection(env, prompt);
      source = "claude";
    } catch (err) {
      console.error("Claude correction failed, falling back", err?.status, err?.message);
    }
  }
  if (!out) {
    out = await workersAiJson(env, prompt.system, [{ role: "user", content: prompt.user }], FEEDBACK_SCHEMA, 300);
    source = "workers-ai";
  }
  if (!out || typeof out.ok !== "boolean") return null;
  return {
    ok: out.ok,
    corrected: String(out.corrected || "").trim(),
    explanation: String(out.explanation || "").trim(),
    english: String(out.english || "").trim(),
    source,
  };
}

// Returns { reply, feedback } or throws.
export async function chatTurn(env, scenario, history, level = 2) {
  if (env.CHAT_MOCK) {
    return {
      reply: { es: "¡Claro! ¿Algo más?", en: "Sure! Anything else?", goalReached: history.length >= 5, ...(level === 1 ? { suggestions: [{ es: "No, gracias", en: "No, thank you" }] } : {}) },
      feedback: { ok: false, corrected: "Quiero dos tacos, por favor.", explanation: "Mock correction for local testing.", english: "I'd like two tacos, please.", source: "mock" },
    };
  }
  const [reply, feedback] = await Promise.all([
    partnerReply(env, scenario, history, level),
    correction(env, scenario, history).catch((err) => {
      console.error("correction failed", err?.message);
      return null;
    }),
  ]);
  return { reply, feedback };
}
