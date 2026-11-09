// Text to speech using the voices built into the phone or computer.

let voicesReady = null;
let generation = 0;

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

function utter(text, voice, lang, rate, pitch = 1) {
  return new Promise((resolve) => {
    // Read "…" placeholders as a pause rather than "dot dot dot".
    const u = new SpeechSynthesisUtterance(text.replace(/…/g, ", "));
    u.lang = voice ? voice.lang : lang;
    if (voice) u.voice = voice;
    u.rate = rate;
    u.pitch = pitch;
    u.onend = u.onerror = () => resolve();
    speechSynthesis.speak(u);
  });
}

export async function speak(text, { langs, voiceURI, rate = 0.9 }) {
  if (!speechSupported()) return;
  const gen = ++generation;
  const voices = await spanishVoices(langs);
  if (gen !== generation) return;
  const voice = voices.find((v) => v.voiceURI === voiceURI) || voices[0];
  speechSynthesis.cancel();
  await utter(text, voice, langs[0], rate);
}

// Plays a dialogue, giving each speaker a different voice when the device
// has more than one Spanish voice (otherwise a different pitch).
export async function speakDialogue(lines, { langs, voiceURI, rate = 1 }) {
  if (!speechSupported()) return;
  const gen = ++generation;
  const voices = await spanishVoices(langs);
  const first = voices.find((v) => v.voiceURI === voiceURI) || voices[0];
  const second = voices.find((v) => v !== first && v.lang === first?.lang) || voices.find((v) => v !== first);
  speechSynthesis.cancel();
  for (const line of lines) {
    if (gen !== generation) return;
    const isB = line.who === "B";
    await utter(line.es, isB ? second || first : first, langs[0], rate, isB && !second ? 1.25 : 1);
    await new Promise((r) => setTimeout(r, 250));
  }
}

export function stopSpeaking() {
  generation++;
  if (speechSupported()) speechSynthesis.cancel();
}
