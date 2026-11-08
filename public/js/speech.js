// Text to speech using the voices built into the phone or computer.

let voicesReady = null;

function loadVoices() {
  if (!("speechSynthesis" in window)) return Promise.resolve([]);
  if (voicesReady) return voicesReady;
  voicesReady = new Promise((resolve) => {
    const have = speechSynthesis.getVoices();
    if (have.length) return resolve(have);
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener("voiceschanged", done, { once: true });
    setTimeout(done, 1500); // some browsers never fire the event
  });
  return voicesReady;
}

export const speechSupported = () => "speechSynthesis" in window;

export async function spanishVoices(langs) {
  const voices = await loadVoices();
  const rank = (v) => {
    const l = v.lang.replace("_", "-");
    const i = langs.findIndex((x) => l.toLowerCase() === x.toLowerCase());
    if (i >= 0) return i;
    return l.toLowerCase().startsWith(langs[0].split("-")[0].toLowerCase()) ? langs.length : -1;
  };
  return voices
    .map((v) => ({ v, r: rank(v) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || Number(b.v.localService) - Number(a.v.localService))
    .map((x) => x.v);
}

export async function speak(text, { langs, voiceURI, rate = 0.9 }) {
  if (!speechSupported()) return;
  const voices = await spanishVoices(langs);
  const voice = voices.find((v) => v.voiceURI === voiceURI) || voices[0];
  // Read "…" placeholders as a pause rather than "dot dot dot".
  const u = new SpeechSynthesisUtterance(text.replace(/…/g, ", "));
  u.lang = voice ? voice.lang : langs[0];
  if (voice) u.voice = voice;
  u.rate = rate;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

export function stopSpeaking() {
  if (speechSupported()) speechSynthesis.cancel();
}
