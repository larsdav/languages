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

// One conversation turn: the partner's reply and feedback on the learner's
// latest message. Returns { reply, feedback } or { error }.
export async function sendChat(lang, scenarioId, messages, level) {
  try {
    const res = await fetch("api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ lang, scenarioId, messages, level }),
      redirect: "manual",
    });
    if (res.type === "opaqueredirect" || res.status === 401 || res.status === 403) return { error: "signin" };
    if (res.status === 429) return { error: "limit" };
    if (!res.ok) return { error: "server" };
    return await res.json();
  } catch {
    return { error: navigator.onLine === false ? "offline" : "network" };
  }
}

// Sends the daily reminder email now, to check it arrives.
export async function sendTestReminder() {
  try {
    const res = await fetch("api/reminder-test", { method: "POST", redirect: "manual" });
    if (res.type === "opaqueredirect" || res.status === 401) return { error: "signin" };
    const body = await res.json().catch(() => ({}));
    return res.ok ? body : { error: body.error || "server" };
  } catch {
    return { error: "network" };
  }
}
