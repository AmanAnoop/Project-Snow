let audio: AudioContext | null = null;

/** Phones only allow sound after a tap. Call it from one. */
export function readySound(): void {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
  } catch { /* No sound on this phone. The word and the color say the same. */ }
}

/** One high note: come in. Two: wait. A low one: no. With a vibration where the phone has it. */
export function signal(kind: "in" | "hold" | "no"): void {
  navigator.vibrate?.(kind === "in" ? 80 : kind === "hold" ? [80, 60, 80] : [200, 80, 200]);
  if (!audio || audio.state !== "running") return;
  const notes = kind === "in" ? [880] : kind === "hold" ? [520, 520] : [200];
  notes.forEach((hz, i) => {
    const at = audio!.currentTime + i * 0.18, tone = audio!.createOscillator(), volume = audio!.createGain();
    tone.frequency.value = hz;
    volume.gain.setValueAtTime(0.25, at);
    volume.gain.exponentialRampToValueAtTime(0.001, at + (kind === "no" ? 0.4 : 0.14));
    tone.connect(volume).connect(audio!.destination);
    tone.start(at);
    tone.stop(at + 0.42);
  });
}
