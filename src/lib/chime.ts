let context: AudioContext | null = null;

/** 브라우저는 손으로 누른 순간에만 소리를 허락하므로 마이크를 누를 때 미리 연다. */
export function prepareChime() {
  try {
    context ??= new AudioContext();
    void context.resume().catch(() => {});
  } catch {
    context = null;
  }
}

/** 말을 알아들었다는 짧은 "띵" */
export function playChime() {
  if (!context || context.state !== "running") return;
  const now = context.currentTime;
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.3, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
  gain.connect(context.destination);
  const tone = context.createOscillator();
  tone.frequency.setValueAtTime(1320, now);
  tone.connect(gain);
  tone.start(now);
  tone.stop(now + 0.17);
}
