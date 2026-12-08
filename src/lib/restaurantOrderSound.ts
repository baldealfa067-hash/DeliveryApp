export const orderTones = ["classic", "bell", "pulse", "siren"] as const;
export type OrderTone = typeof orderTones[number];
type Tone = { notes: number[]; spacing: number; duration: number; volume: number; wave: OscillatorType };

const tones: Record<OrderTone, Tone> = {
  classic: { notes: [659.25, 880], spacing: 0.14, duration: 0.18, volume: 0.18, wave: "sine" },
  bell: { notes: [784, 1047, 784, 1047], spacing: 0.19, duration: 0.17, volume: 0.42, wave: "triangle" },
  pulse: { notes: [950, 950, 950, 1200], spacing: 0.2, duration: 0.13, volume: 0.42, wave: "triangle" },
  siren: { notes: [660, 990, 660, 990, 1320], spacing: 0.16, duration: 0.15, volume: 0.38, wave: "square" },
};

const playingUntil = new WeakMap<AudioContext, number>();

export function playOrderSound(context: AudioContext, tone: OrderTone) {
  const now = context.currentTime;
  if ((playingUntil.get(context) ?? 0) > now) return;
  const { notes, spacing, duration, volume, wave } = tones[tone];
  playingUntil.set(context, now + (notes.length - 1) * spacing + duration);

  notes.forEach((frequency, index) => {
    const start = now + spacing * index;
    const note = context.createOscillator();
    const envelope = context.createGain();
    note.type = wave;
    note.frequency.value = frequency;
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(volume, start + 0.02);
    envelope.gain.linearRampToValueAtTime(0, start + duration);
    note.connect(envelope).connect(context.destination);
    note.onended = () => { note.disconnect(); envelope.disconnect(); };
    note.start(start);
    note.stop(start + duration);
  });
}
