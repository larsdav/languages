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
