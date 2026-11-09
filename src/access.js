// Checks the Cloudflare Access sign-in token on each API request.
// Fails closed: without Access in front of the app, the API answers 401.

let certCache = { team: null, keys: null, at: 0 };

function b64urlDecode(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

const decodeJson = (part) => JSON.parse(new TextDecoder().decode(b64urlDecode(part)));

async function teamKeys(team, fetcher) {
  if (certCache.team === team && Date.now() - certCache.at < 3600_000) return certCache.keys;
  const res = await fetcher(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Access certs: ${res.status}`);
  const { keys } = await res.json();
  certCache = { team, keys, at: Date.now() };
  return keys;
}

function tokenFrom(request) {
  const header = request.headers.get("cf-access-jwt-assertion");
  if (header) return header;
  const cookie = request.headers.get("cookie") || "";
  const m = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return m ? m[1] : null;
}

// Returns the signed-in email, or null.
export async function accessEmail(request, env, { fetcher = fetch, now = Date.now() } = {}) {
  const team = env.ACCESS_TEAM_DOMAIN;
  const allowed = String(env.ACCESS_EMAILS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!team || !allowed.length) return null;
  const token = tokenFrom(request);
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = decodeJson(parts[0]);
    const claims = decodeJson(parts[1]);
    if (header.alg !== "RS256") return null;
    const jwk = (await teamKeys(team, fetcher)).find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      b64urlDecode(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    if (!ok) return null;
    const secs = now / 1000;
    if (typeof claims.exp !== "number" || claims.exp < secs) return null;
    if (claims.nbf && claims.nbf > secs + 60) return null;
    if (claims.iss !== `https://${team}`) return null;
    if (env.ACCESS_AUD) {
      const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      if (!aud.includes(env.ACCESS_AUD)) return null;
    }
    const email = String(claims.email || "").toLowerCase();
    return allowed.includes(email) ? email : null;
  } catch {
    return null;
  }
}

export function _resetCertCache() {
  certCache = { team: null, keys: null, at: 0 };
}
