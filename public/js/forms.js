// How every form in the app reports problems: plain-words rules (pure, tested
// in test/forms.test.mjs) and one small DOM helper that shows, announces and
// clears them. Any new form uses this too.

export const MSG = {
  emptyMessage: "Write something to send.",
  tripNeedsPlace: "Choose where you're going, or clear the date.",
  tripPast: "Pick a date that hasn't passed.",
  notBackup: "That file isn't a progress backup.",
};

export const wrongFile = (langName) => `That isn't a progress file for ${langName}. Choose one you downloaded here.`;

// Each rule returns a sentence for the learner, or null when the value is fine.
export function validateMessage(text) {
  return typeof text === "string" && text.trim() ? null : MSG.emptyMessage;
}

// `todayNum` is a day number (as srs.dayNumber gives), passed in. A place with
// no date is fine; a date with no place is thrown away by the app, so it is an error.
export function validateTrip({ place, date } = {}, todayNum) {
  if (!date) return null;
  if (!place) return MSG.tripNeedsPlace;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return MSG.tripPast;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const real = new Date(ms);
  if (real.getUTCFullYear() !== y || real.getUTCMonth() !== mo - 1 || real.getUTCDate() !== d) return MSG.tripPast;
  return Math.floor(ms / 86400000) < todayNum ? MSG.tripPast : null;
}

export function validateProgressFile(data, langCode, langName) {
  return data && typeof data === "object" && data.lang === langCode && data.progress?.cards && typeof data.progress.cards === "object" ? null : wrongFile(langName);
}

export function validateProgressText(text, langCode, langName) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return MSG.notBackup;
  }
  return validateProgressFile(data, langCode, langName);
}

// A refusal or failure from the server, in words for the learner: no codes.
// `error` is the server's code ("bad messages"); `offline` means no connection.
export function explainFailure({ status, error, offline } = {}) {
  if (offline) return "You're offline. Your message is kept; send it when you're back.";
  if (status === 401 || status === 403 || error === "signin") return "Your sign-in expired. Reload the page to sign in again.";
  if (status === 429) return "You've used today's conversation allowance. It comes back tomorrow.";
  if (status === 404) return "That conversation isn't available any more. Go back and pick another.";
  if (status === 413) return "That was too long to send. Shorten it and try again.";
  if (status === 400) return "That message couldn't be sent. Check it and try again.";
  if (status === 501) return "Email isn't set up for this app yet.";
  if (status >= 500) return "The service had a problem. Try again in a moment.";
  return "Couldn't reach the app. Check your connection and try again.";
}

// ---------- DOM ----------

// Shows `message` under `input` (or after `opts.after`), marks the input
// invalid and points it at the message. The message is role="alert", so a
// screen reader speaks it.
export function showError(input, message, opts = {}) {
  if (input.dataset.desc !== undefined) clearError(input); // showing again: start from the original wiring
  const id = `${input.id}-error`;
  const p = document.createElement("p");
  p.id = id;
  p.className = "field-error";
  p.setAttribute("role", "alert");
  p.textContent = message;
  (opts.after || input).insertAdjacentElement("afterend", p);
  if (input.dataset.desc === undefined) input.dataset.desc = input.getAttribute("aria-describedby") || "";
  input.setAttribute("aria-invalid", "true");
  input.setAttribute("aria-describedby", [id, input.dataset.desc].filter(Boolean).join(" "));
  return p;
}

export function clearError(input) {
  document.getElementById(`${input.id}-error`)?.remove();
  input.removeAttribute("aria-invalid");
  if (input.dataset.desc !== undefined) {
    if (input.dataset.desc) input.setAttribute("aria-describedby", input.dataset.desc);
    else input.removeAttribute("aria-describedby");
    delete input.dataset.desc;
  }
}

// Moves focus to the first field in `root` that is marked invalid.
export function focusFirst(root) {
  const el = root.querySelector('[aria-invalid="true"]');
  el?.focus();
  return el || null;
}
