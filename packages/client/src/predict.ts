import {
  cloneState, step,
  type GameState, type InputCommand, type PlayerId, type TickInputs, type Vec2,
} from '@blast/shared';

const CORRECTION_DECAY = 12;  // fraction/s: exponential decay, time constant ~83 ms (1/12 s)
const SNAP_THRESHOLD = 300;   // px: bigger corrections are teleports, don't glide
const DEADBAND = 0.5;         // px: corrections smaller than this are float noise

export class Predictor {
  state: GameState;
  pending: InputCommand[] = [];
  renderOffset: Vec2 = { x: 0, y: 0 };
  lastCorrection = 0;

  constructor(readonly playerId: PlayerId, initial: GameState) {
    this.state = cloneState(initial);
  }

  applyLocalInput(cmd: InputCommand): void {
    this.pending.push(cmd);
    this.state = this.stepWith(this.state, cmd);
  }

  onSnapshot(serverState: GameState, lastProcessedSeq: [number, number]): void {
    const acked = lastProcessedSeq[this.playerId];
    this.pending = this.pending.filter((c) => c.seq > acked);

    // Where we were drawing (predicted + any decaying offset) and where the
    // prediction actually sat, captured before we overwrite this.state.
    const renderedBefore = this.renderPos();
    const predictedBefore = this.state.players[this.playerId].pos;

    let s = cloneState(serverState);
    for (const cmd of this.pending) s = this.stepWith(s, cmd);
    this.state = s;

    const after = this.state.players[this.playerId].pos;
    // The snap/glide decision uses the RAW correction (predicted-vs-authoritative),
    // never the accumulated visual error - otherwise a residual offset could pull
    // a genuine teleport under the snap threshold and make a respawn glide.
    this.lastCorrection = Math.hypot(predictedBefore.x - after.x, predictedBefore.y - after.y);
    if (this.lastCorrection >= SNAP_THRESHOLD) {
      // Teleport/respawn: draw exactly at the authoritative spot, no glide.
      this.renderOffset = { x: 0, y: 0 };
      return;
    }
    // Glide: keep the rendered position continuous, then decay toward truth. The
    // deadband applies to the visual gap left to close (which includes any still-
    // decaying offset), not the raw correction - so a tiny fresh correction never
    // pops a mid-glide offset back to zero.
    const ox = renderedBefore.x - after.x;
    const oy = renderedBefore.y - after.y;
    this.renderOffset = Math.hypot(ox, oy) < DEADBAND ? { x: 0, y: 0 } : { x: ox, y: oy };
  }

  decayOffset(dtSec: number): void {
    const f = Math.max(0, 1 - CORRECTION_DECAY * dtSec);
    this.renderOffset.x *= f;
    this.renderOffset.y *= f;
    if (Math.hypot(this.renderOffset.x, this.renderOffset.y) < 0.1) {
      this.renderOffset = { x: 0, y: 0 };
    }
  }

  renderPos(): Vec2 {
    const p = this.state.players[this.playerId].pos;
    return { x: p.x + this.renderOffset.x, y: p.y + this.renderOffset.y };
  }

  private stepWith(s: GameState, cmd: InputCommand): GameState {
    const inputs: TickInputs = [null, null];
    inputs[this.playerId] = cmd;
    return step(s, inputs);
  }
}
