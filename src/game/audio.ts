export type Sfx = {
  unlock: () => void;
  setMuted: (muted: boolean) => void;
  pickup: (index: number) => void;
  hop: () => void;
  win: () => void;
  music: (on: boolean) => void;
  pump: () => void;
  dispose: () => void;
};

const SCALE = [349.23, 440, 523.25, 587.33, 698.46];
const BASS = [87.31, 130.81, 110, 130.81];
const PHRASE = [0, -1, 2, -1, 3, 2, -1, 1, -1, 2, 4, -1, 1, -1, 0, -1];
const STEP = 60 / 80 / 2;

export function createSfx(): Sfx {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let musicGain: GainNode | null = null;
  let muted = false;
  let playing = false;
  let nextAt = 0;
  let stepIndex = 0;
  let pad: { osc: OscillatorNode; amp: GainNode }[] = [];

  const context = () => {
    if (!ctx) {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 1;
      master.connect(ctx.destination);
      musicGain = ctx.createGain();
      musicGain.gain.value = 0.0001;
      musicGain.connect(master);
    }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  };

  const tone = (freq: number, when: number, dur: number, gain: number, type: OscillatorType) => {
    if (muted || !ctx || !master) return;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, when);
    amp.gain.setValueAtTime(gain, when);
    amp.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.connect(amp);
    amp.connect(master);
    osc.start(when);
    osc.stop(when + dur + 0.02);
  };

  const pluck = (freq: number, when: number, dur: number, gain: number) => {
    if (!ctx || !musicGain) return;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, when);
    amp.gain.setValueAtTime(0.0001, when);
    amp.gain.exponentialRampToValueAtTime(gain, when + 0.03);
    amp.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.connect(amp);
    amp.connect(musicGain);
    osc.start(when);
    osc.stop(when + dur + 0.02);
  };

  const ensurePad = () => {
    if (pad.length || !ctx || !musicGain) return;
    for (const freq of [174.61, 261.63]) {
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      amp.gain.value = freq < 200 ? 0.02 : 0.012;
      osc.connect(amp);
      amp.connect(musicGain);
      osc.start();
      pad.push({ osc, amp });
    }
  };

  const stopPad = () => {
    const now = ctx?.currentTime ?? 0;
    for (const node of pad) {
      try {
        node.osc.stop(now + 0.3);
      } catch {
        /* already stopped */
      }
    }
    pad = [];
  };

  return {
    unlock() {
      context();
    },
    setMuted(next) {
      muted = next;
      if (!ctx || !master) return;
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setValueAtTime(next ? 0 : 1, ctx.currentTime);
    },
    pickup(index) {
      const c = context();
      const t = c.currentTime;
      const root = 494 + index * 28;
      tone(root, t, 0.12, 0.05, "sine");
      tone(root * 1.5, t + 0.07, 0.16, 0.04, "sine");
    },
    hop() {
      const c = context();
      if (muted || !master) return;
      const t = c.currentTime;
      const osc = c.createOscillator();
      const amp = c.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(300, t);
      osc.frequency.exponentialRampToValueAtTime(720, t + 0.07);
      osc.frequency.exponentialRampToValueAtTime(480, t + 0.14);
      amp.gain.setValueAtTime(0.0001, t);
      amp.gain.exponentialRampToValueAtTime(0.07, t + 0.02);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(amp);
      amp.connect(master);
      osc.start(t);
      osc.stop(t + 0.18);
    },
    win() {
      const c = context();
      const t = c.currentTime;
      [523, 659, 784, 1046].forEach((freq, i) => {
        tone(freq, t + i * 0.09, 0.32, 0.055, "triangle");
      });
    },
    music(on) {
      if (on === playing) return;
      const c = context();
      if (!musicGain) return;
      playing = on;
      const now = c.currentTime;
      musicGain.gain.cancelScheduledValues(now);
      musicGain.gain.setValueAtTime(Math.max(musicGain.gain.value, 0.0001), now);
      musicGain.gain.exponentialRampToValueAtTime(on ? 1 : 0.0001, now + (on ? 0.7 : 0.28));
      if (on) {
        ensurePad();
        stepIndex = 0;
        nextAt = now + 0.08;
      } else {
        stopPad();
      }
    },
    pump() {
      if (!playing || !ctx || muted) return;
      if (nextAt < ctx.currentTime) nextAt = ctx.currentTime + 0.05;
      const horizon = ctx.currentTime + 0.28;
      while (nextAt < horizon) {
        const i = stepIndex % PHRASE.length;
        const degree = PHRASE[i] ?? -1;
        if (degree >= 0) pluck(SCALE[degree] ?? SCALE[0], nextAt, 0.46, 0.03);
        if (i % 4 === 0) pluck(BASS[(i / 4) % BASS.length] ?? BASS[0], nextAt, 0.72, 0.02);
        nextAt += STEP;
        stepIndex += 1;
      }
    },
    dispose() {
      playing = false;
      stopPad();
      if (ctx && ctx.state !== "closed") void ctx.close();
      ctx = null;
      master = null;
      musicGain = null;
    },
  };
}
