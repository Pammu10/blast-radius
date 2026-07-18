const MUTE_KEY = 'blast-muted';

type Wave = 'sine' | 'square' | 'sawtooth' | 'triangle';

// Procedurally generated so no binary audio asset needs to be bundled or licensed.
const BPM = 160;
const SIXTEENTH = 60 / BPM / 4;
const STEPS_PER_BAR = 16;
const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.12;
const MUSIC_TARGET_GAIN = 0.5;

const E1 = 41.2, D2 = 73.42, E2 = 82.41, G2 = 98.0, A2 = 110.0, B2 = 123.47;
const D3 = 146.83, E3 = 164.81, G3 = 196.0, B3 = 246.94;

// 16-step 8th-note bassline, two bars that alternate for a little movement.
const BASS_PATTERNS: (number | null)[][] = [
  [E2, null, E2, null, E2, null, E2, null, G2, null, E2, null, D2, null, E2, null],
  [E2, null, E2, null, A2, null, E2, null, G2, null, E2, null, B2, null, D2, null],
];
// Sparse offbeat 16th-note pluck arpeggio on top.
const LEAD_PATTERNS: (number | null)[][] = [
  [null, null, null, null, E3, null, null, null, null, null, G3, null, null, null, B3, null],
  [null, null, null, null, D3, null, null, null, null, null, B3, null, null, null, G3, null],
];
const KICK_STEPS = new Set([0, 4, 8, 12]);
const HAT_STEPS = new Set([2, 6, 10, 14]);
const SUB_STEPS = new Set([0, 8]); // low sub pulse under the kick, every half-bar

class Sfx {
  private ctx: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private nextStepTime = 0;
  private stepIndex = 0;
  private musicStarted = false;
  muted = localStorage.getItem(MUTE_KEY) === '1';

  private ensureCtx(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(muted ? 0 : MUSIC_TARGET_GAIN, this.ctx.currentTime, 0.05);
    } else if (!muted) {
      this.startMusic();
    }
  }

  private tone(freq: number, durationMs: number, wave: Wave, gainPeak: number, glideTo?: number): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    if (glideTo !== undefined) osc.frequency.exponentialRampToValueAtTime(glideTo, ctx.currentTime + durationMs / 1000);
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(gainPeak, ctx.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + durationMs / 1000);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationMs / 1000 + 0.02);
  }

  click(): void { this.tone(720, 60, 'square', 0.04); }
  shoot(): void { this.tone(880, 70, 'sawtooth', 0.05, 340); }
  hit(): void { this.tone(180, 120, 'square', 0.09, 60); }
  roundWin(): void { this.tone(520, 180, 'triangle', 0.08, 900); }
  roundLose(): void { this.tone(260, 220, 'sawtooth', 0.07, 90); }
  matchWin(): void {
    this.tone(523, 130, 'triangle', 0.09);
    setTimeout(() => this.tone(659, 130, 'triangle', 0.09), 110);
    setTimeout(() => this.tone(784, 220, 'triangle', 0.1), 220);
  }
  matchLose(): void { this.tone(200, 500, 'sawtooth', 0.08, 60); }

  /** Starts the looping background track. Idempotent; safe to call from any user-gesture handler. */
  startMusic(): void {
    if (this.musicStarted) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    this.musicStarted = true;
    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = MUSIC_TARGET_GAIN;
    this.musicGain.connect(ctx.destination);
    this.noiseBuffer = this.buildNoiseBuffer(ctx);
    this.nextStepTime = ctx.currentTime + 0.1;
    this.stepIndex = 0;
    this.schedulerTimer = setInterval(() => this.scheduler(), LOOKAHEAD_MS);
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 0.3, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  private scheduler(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    while (this.nextStepTime < ctx.currentTime + SCHEDULE_AHEAD_SEC) {
      this.scheduleStep(this.stepIndex, this.nextStepTime);
      this.nextStepTime += SIXTEENTH;
      this.stepIndex = (this.stepIndex + 1) % (STEPS_PER_BAR * BASS_PATTERNS.length);
    }
  }

  private scheduleStep(globalStep: number, time: number): void {
    const bar = Math.floor(globalStep / STEPS_PER_BAR) % BASS_PATTERNS.length;
    const s = globalStep % STEPS_PER_BAR;
    if (KICK_STEPS.has(s)) this.scheduleKick(time, SUB_STEPS.has(s));
    if (HAT_STEPS.has(s)) this.scheduleHat(time);
    const bassFreq = BASS_PATTERNS[bar][s];
    if (bassFreq) this.scheduleVoice(time, bassFreq, 0.14, 'sawtooth', 0.16, 900);
    const leadFreq = LEAD_PATTERNS[bar][s];
    if (leadFreq) this.scheduleVoice(time, leadFreq, 0.16, 'square', 0.07, 2200);
  }

  private scheduleKick(time: number, sub: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicGain) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(sub ? 130 : 150, time);
    osc.frequency.exponentialRampToValueAtTime(40, time + 0.1);
    gain.gain.setValueAtTime(0.5, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.18);
  }

  private scheduleHat(time: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicGain || !this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 7000;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.08, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.04);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    src.start(time);
    src.stop(time + 0.05);
  }

  private scheduleVoice(
    time: number, freq: number, durationSec: number, wave: Wave, gainPeak: number, filterHz: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicGain) return;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, time);
    filter.type = 'lowpass';
    filter.frequency.value = filterHz;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(gainPeak, time + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + durationSec);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + durationSec + 0.02);
  }
}

export const sfx = new Sfx();
