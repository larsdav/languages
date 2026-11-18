// Talks to the sync server. Every call reports "signin" when Cloudflare
// Access is not in front of the app or the sign-in has expired.

async function call(path, init = {}) {
  try {
    const res = await fetch(path, { ...init, redirect: "manual", cache: "no-store" });
    if (res.type === "opaqueredirect" || res.status === 401 || res.status === 403) return { error: "signin" };
    if (!res.ok) return { error: "server" };
    return await res.json();
  } catch {
    return { error: navigator.onLine === false ? "offline" : "network" };
  }
}

export const whoAmI = () => call("api/me");

export function pushProgress(lang, progress) {
  return call(`api/progress?lang=${encodeURIComponent(lang)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ progress }),
  });
}

// What a failed request hands back: `error` is the kind ("signin", "server",
// "offline", "network"), `status` the HTTP status (0 when none) and `code` the
// server's own reason, so the page can explain it (see forms.js explainFailure).
async function failure(res) {
  const body = await res.json().catch(() => ({}));
  return { error: "server", status: res.status, code: body.error || "", detail: body.detail || "" };
}
const noReach = () => ({ error: navigator.onLine === false ? "offline" : "network", status: 0, code: "" });

// One conversation turn: the partner's reply and feedback on the learner's
// latest message. Returns { reply, feedback } or { error, status, code }.
export async function sendChat(lang, scenarioId, messages, level) {
  try {
    const res = await fetch("api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ lang, scenarioId, messages, level }),
      redirect: "manual",
    });
    if (res.type === "opaqueredirect" || res.status === 401 || res.status === 403) return { error: "signin", status: 401, code: "" };
    if (!res.ok) return await failure(res);
    return await res.json();
  } catch {
    return noReach();
  }
}

// Sends the daily reminder email now, to check it arrives.
export async function sendTestReminder() {
  try {
    const res = await fetch("api/reminder-test", { method: "POST", redirect: "manual" });
    if (res.type === "opaqueredirect" || res.status === 401) return { error: "signin", status: 401, code: "" };
    if (!res.ok) return await failure(res);
    return await res.json().catch(() => ({}));
  } catch {
    return noReach();
  }
}
