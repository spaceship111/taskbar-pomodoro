let ctx;

function context() {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

export function playChime(kind = "focus") {
  const audio = context();
  const now = audio.currentTime;
  const notes = kind === "focus" ? [392, 523.25, 659.25] : [523.25, 392, 329.63];
  notes.forEach((freq, index) => {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    const start = now + index * 0.16;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.08, start + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(start);
    osc.stop(start + 0.45);
  });
}

export function primeAudio() {
  try {
    context();
  } catch {
    // Autoplay may be blocked until a click.
  }
}
