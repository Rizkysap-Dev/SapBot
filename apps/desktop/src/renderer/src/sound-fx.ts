import type { PersonalSettings } from "@sapbot/contracts";

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    if (sharedAudioCtx && sharedAudioCtx.state !== "closed") {
      if (sharedAudioCtx.state === "suspended") {
        void sharedAudioCtx.resume().catch(() => {});
      }
      return sharedAudioCtx;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    sharedAudioCtx = new AudioCtx();
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function playTaskCompletionSound(theme: PersonalSettings["taskSound"]): void {
  if (theme === "off") return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const freqMap: Record<Exclude<PersonalSettings["taskSound"], "off">, [number, number]> = {
      classic: [523.25, 659.25],
      default: [587.33, 880],
      mech: [330, 440],
      bubble: [659.25, 987.77],
      press: [440, 554.37],
    };
    const [f1, f2] = freqMap[theme] ?? [523.25, 659.25];
    osc.type = theme === "mech" ? "triangle" : "sine";
    osc.frequency.setValueAtTime(f1, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(f2, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.24);
  } catch {
    // Ignore audio context autoplay restrictions
  }
}

export function playUiInteractionSound(
  enabled: boolean,
  theme: PersonalSettings["soundTheme"] = "default",
): void {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const spec: Record<
      PersonalSettings["soundTheme"],
      { type: OscillatorType; f1: number; f2: number; dur: number }
    > = {
      default: { type: "sine", f1: 680, f2: 760, dur: 0.05 },
      mech: { type: "square", f1: 240, f2: 140, dur: 0.035 },
      bubble: { type: "sine", f1: 480, f2: 880, dur: 0.07 },
      press: { type: "triangle", f1: 380, f2: 290, dur: 0.04 },
    };
    const chosen = spec[theme] ?? spec.default;
    osc.type = chosen.type;
    osc.frequency.setValueAtTime(chosen.f1, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(chosen.f2, ctx.currentTime + chosen.dur);
    gain.gain.setValueAtTime(0.045, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + chosen.dur + 0.01);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + chosen.dur + 0.02);
  } catch {
    // Ignore audio context restrictions
  }
}
