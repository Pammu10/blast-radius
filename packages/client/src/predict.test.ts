import { describe, expect, it } from 'vitest';
import { Predictor } from './predict';
import {
  beginCountdown, cloneState, createInitialState, nullInput, step,
  type GameState, type InputCommand, type TickInputs,
} from '@blast/shared';

function cmd(seq: number, right = true): InputCommand {
  return { ...nullInput(), seq, tick: seq,
    buttons: { up: false, down: false, left: false, right } };
}

function playingState(): GameState {
  const s = createInitialState();
  beginCountdown(s);
  s.phase = 'playing';
  s.countdown = 0;
  return s;
}

/** Server-side truth for a list of player-0 commands. */
function serverSim(initial: GameState, cmds: InputCommand[]): GameState {
  let s = cloneState(initial);
  for (const c of cmds) s = step(s, [c, null] as TickInputs);
  return s;
}

describe('Predictor', () => {
  it('moves the local player immediately on input', () => {
    const init = playingState();
    const p = new Predictor(0, init);
    const x0 = p.state.players[0].pos.x;
    p.applyLocalInput(cmd(1));
    expect(p.state.players[0].pos.x).toBeGreaterThan(x0);
    expect(p.pending).toHaveLength(1);
  });

  it('perfect prediction reconciles with zero correction', () => {
    const init = playingState();
    const p = new Predictor(0, init);
    const cmds = [cmd(1), cmd(2), cmd(3), cmd(4)];
    for (const c of cmds) p.applyLocalInput(c);
    const predicted = { ...p.state.players[0].pos };
    // Server has processed the first two commands:
    const serverState = serverSim(init, cmds.slice(0, 2));
    p.onSnapshot(serverState, [2, 0]);
    expect(p.pending.map((c) => c.seq)).toEqual([3, 4]);
    expect(p.state.players[0].pos.x).toBeCloseTo(predicted.x, 6);
    expect(p.state.players[0].pos.y).toBeCloseTo(predicted.y, 6);
    expect(p.lastCorrection).toBeLessThan(0.5);
    expect(p.renderOffset).toEqual({ x: 0, y: 0 });
  });

  it('divergent prediction produces a smoothing offset that decays', () => {
    const init = playingState();
    const p = new Predictor(0, init);
    for (const c of [cmd(1), cmd(2), cmd(3)]) p.applyLocalInput(c);
    const predictedX = p.state.players[0].pos.x;
    // Server disagrees: it saw only LEFT movement.
    const serverState = serverSim(init, [cmd(1, false), cmd(2, false), cmd(3, false)]);
    serverState.players[0].vel = { x: 0, y: 0 };
    p.onSnapshot(serverState, [3, 0]);
    expect(p.pending).toHaveLength(0);
    // Authoritative position adopted...
    expect(p.state.players[0].pos.x).toBeLessThan(predictedX);
    // ...but rendering is offset back toward where the player saw themselves:
    expect(p.lastCorrection).toBeGreaterThan(1);
    expect(p.renderPos().x).toBeCloseTo(predictedX, 0);
    for (let i = 0; i < 60; i++) p.decayOffset(1 / 60);
    expect(Math.abs(p.renderOffset.x)).toBeLessThan(0.5);
  });

  it('huge corrections (respawn) snap instead of gliding', () => {
    const init = playingState();
    const p = new Predictor(0, init);
    p.applyLocalInput(cmd(1));
    const serverState = playingState();
    serverState.players[0].pos = { x: 1200, y: 100 }; // teleported far away
    p.onSnapshot(serverState, [1, 0]);
    expect(p.renderOffset).toEqual({ x: 0, y: 0 });
    expect(p.renderPos()).toEqual({ x: 1200, y: 100 });
  });

  it('measures the correction from the prediction, not a still-decaying offset', () => {
    const init = playingState();
    const p = new Predictor(0, init);
    for (const c of [cmd(1), cmd(2), cmd(3)]) p.applyLocalInput(c);
    // First snapshot diverges, arming a non-zero render offset.
    const s1 = serverSim(init, [cmd(1, false), cmd(2, false), cmd(3, false)]);
    s1.players[0].vel = { x: 0, y: 0 };
    p.onSnapshot(s1, [3, 0]);
    expect(Math.hypot(p.renderOffset.x, p.renderOffset.y)).toBeGreaterThan(1);
    // Second snapshot agrees exactly with the current prediction. Even though a
    // render offset is still decaying, there is no real disagreement, so the
    // correction must read ~0 (measuring rendered-vs-server would report the offset).
    const renderBefore = p.renderPos();
    const predicted = { ...p.state.players[0].pos };
    const s2 = cloneState(s1);
    s2.players[0].pos = { ...predicted };
    p.onSnapshot(s2, [3, 0]);
    expect(p.lastCorrection).toBeLessThan(0.5);
    // ...and the rendered position must not pop: the mid-glide offset is preserved,
    // not snapped to zero just because this snapshot's raw correction was tiny.
    expect(p.renderPos().x).toBeCloseTo(renderBefore.x, 6);
    expect(p.renderPos().y).toBeCloseTo(renderBefore.y, 6);
  });
});
