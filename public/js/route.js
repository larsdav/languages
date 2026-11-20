// Which screen a refresh opens on: the plain screens are kept in the address (#grammar, #lesson/<id>), nothing else is.
// Practice sessions are never in the address, so a refresh in the middle of one goes Home.
export const SCREENS = ["packs", "settings", "talks", "grammar", "phrasebook", "progress", "levels"];

/** The address for a screen: "" for Home, "#grammar", "#lesson/<id>". */
export function routeHash(screen, id) {
  if (screen === "lesson" && id) return `#lesson/${encodeURIComponent(id)}`;
  return SCREENS.includes(screen) ? `#${screen}` : "";
}

/** What `hash` names: { screen: "home" } for anything unknown, else { screen } or { screen: "lesson", id }.
 *  A lesson id not in `lessonIds` is unknown. */
export function parseRoute(hash, lessonIds = []) {
  const h = String(hash || "").replace(/^#/, "");
  if (SCREENS.includes(h)) return { screen: h };
  const m = /^lesson\/(.+)$/.exec(h);
  if (m) {
    let id;
    try { id = decodeURIComponent(m[1]); } catch { return { screen: "home" }; }
    if (lessonIds.includes(id)) return { screen: "lesson", id };
  }
  return { screen: "home" };
}
