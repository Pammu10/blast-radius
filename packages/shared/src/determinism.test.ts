import { describe, expect, it } from 'vitest';
import { createInitialState } from './state';
import { beginCountdown, step, type TickInputs } from './sim';
import { nullInput, type InputCommand } from './input';

/** Deterministic pseudo-random input script — no Math.random. */
function scriptedInput(player: 0 | 1, tick: number): InputCommand {
  const h = (tick * 2654435761 + player * 97) >>> 0;
  return {
    seq: tick,
    tick,
    buttons: {
      up: (h & 1) === 1,
      down: (h & 2) === 2,
      left: (h & 4) === 4,
      right: (h & 8) === 8,
    },
    aimAngle: ((h % 628) - 314) / 100,
    fire: (h & 16) === 16,
  };
}

function playThrough(ticks: number): string {
  let s = createInitialState();
  beginCountdown(s);
  for (let t = 1; t <= ticks; t++) {
    const inputs: TickInputs = [scriptedInput(0, t), scriptedInput(1, t)];
    s = step(s, inputs);
  }
  return JSON.stringify(s);
}

describe('sim determinism', () => {
  it('same input script twice produces byte-identical state after 600 ticks', () => {
    expect(playThrough(600)).toBe(playThrough(600));
  });

  it('absent inputs match a held no-op input for state evolution', () => {
    // A no-op input must hold the player's current aim: nullInput()'s
    // aimAngle of 0 would stomp player 1's spawn aim of PI.
    let a = createInitialState();
    let b = createInitialState();
    beginCountdown(a);
    beginCountdown(b);
    for (let t = 0; t < 120; t++) {
      a = step(a, [null, null]);
      b = step(b, [
        { ...nullInput(), aimAngle: b.players[0].aimAngle },
        { ...nullInput(), aimAngle: b.players[1].aimAngle },
      ]);
    }
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
