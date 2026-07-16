import { cloneState, type GameState } from '@blast/shared';

const MAX_BUFFER = 30;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class InterpolationBuffer {
  private buf: { time: number; state: GameState }[] = [];

  constructor(readonly delayMs = 100) {}

  push(state: GameState, timeMs: number): void {
    this.buf.push({ time: timeMs, state });
    while (this.buf.length > MAX_BUFFER) this.buf.shift();
  }

  sample(nowMs: number): GameState | null {
    if (this.buf.length === 0) return null;
    const rt = nowMs - this.delayMs;
    const newest = this.buf[this.buf.length - 1];
    const oldest = this.buf[0];
    if (rt >= newest.time) return cloneState(newest.state);
    if (rt <= oldest.time) return cloneState(oldest.state);

    let a = oldest;
    let b = newest;
    for (let i = 0; i < this.buf.length - 1; i++) {
      if (this.buf[i].time <= rt && this.buf[i + 1].time >= rt) {
        a = this.buf[i];
        b = this.buf[i + 1];
        break;
      }
    }
    const t = (rt - a.time) / Math.max(1e-9, b.time - a.time);
    const out = cloneState(b.state);
    for (const p of out.players) {
      const pa = a.state.players[p.id];
      p.pos = { x: lerp(pa.pos.x, p.pos.x, t), y: lerp(pa.pos.y, p.pos.y, t) };
    }
    for (const proj of out.projectiles) {
      const pa = a.state.projectiles.find((q) => q.id === proj.id);
      if (pa) proj.pos = { x: lerp(pa.pos.x, proj.pos.x, t), y: lerp(pa.pos.y, proj.pos.y, t) };
    }
    return out;
  }
}
