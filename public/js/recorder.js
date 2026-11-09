// Records a short clip from the microphone and sends it to the server
// for speech-to-text.

export const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

function pickType() {
  const types = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"];
  return types.find((t) => MediaRecorder.isTypeSupported?.(t)) || "";
}

// Starts recording. Returns { stop } where stop() resolves to a Blob.
// Recording stops by itself after maxMs.
export async function startRecording({ maxMs = 10000, onAutoStop } = {}) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const type = pickType();
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((resolve) => {
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      resolve(new Blob(chunks, { type: rec.mimeType || type || "audio/webm" }));
    };
  });
  rec.start();
  const timer = setTimeout(() => {
    if (rec.state === "recording") {
      rec.stop();
      onAutoStop?.();
    }
  }, maxMs);
  return {
    stop() {
      clearTimeout(timer);
      if (rec.state === "recording") rec.stop();
      return done;
    },
  };
}

// Returns { text } or { error: "signin" | "limit" | "network" | "server" }.
export async function transcribe(blob, lang) {
  try {
    const res = await fetch(`api/stt?lang=${encodeURIComponent(lang)}`, {
      method: "POST",
      body: blob,
      headers: { "content-type": blob.type || "application/octet-stream" },
      redirect: "manual",
    });
    if (res.type === "opaqueredirect" || res.status === 401) return { error: "signin" };
    if (res.status === 429) return { error: "limit" };
    if (!res.ok) return { error: "server" };
    return await res.json();
  } catch {
    return { error: "network" };
  }
}
