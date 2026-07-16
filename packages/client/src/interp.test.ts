import { describe, expect, it } from 'vitest';
import { InterpolationBuffer } from './interp';
import { createInitialState } from '@blast/shared';

function stateWithP1At(x: number, y: number, tick: number) {
  const s = createInitialState();
  s.tick = tick;
  s.players[1].pos = { x, y };
  return s;
}

describe('InterpolationBuffer', () => {
  it('returns null before any snapshot', () => {
    expect(new InterpolationBuffer(100).sample(0)).toBeNull();
  });

  it('lerps player positions between bracketing snapshots', () => {
    const buf = new InterpolationBuffer(100);
    buf.push(stateWithP1At(1000, 400, 2), 1000);
    buf.push(stateWithP1At(1100, 500, 4), 1066);
    // render time = 1133 - 100 = 1033, exactly halfway between 1000 and 1066:
    const s = buf.sample(1133);
    expect(s).not.toBeNull();
    expect(s!.players[1].pos.x).toBeCloseTo(1050, 3);
    expect(s!.players[1].pos.y).toBeCloseTo(450, 3);
  });

  it('clamps to the newest snapshot instead of extrapolating', () => {
    const buf = new InterpolationBuffer(100);
    buf.push(stateWithP1At(1000, 400, 2), 1000);
    buf.push(stateWithP1At(1100, 500, 4), 1066);
    const s = buf.sample(5000);
    expect(s!.players[1].pos).toEqual({ x: 1100, y: 500 });
  });

  it('lerps projectiles by id and shows new ones at their newest position', () => {
    const a = createInitialState();
    a.projectiles = [{ id: 1, owner: 0, pos: { x: 100, y: 100 }, vel: { x: 900, y: 0 } }];
    const b = createInitialState();
    b.projectiles = [
      { id: 1, owner: 0, pos: { x: 160, y: 100 }, vel: { x: 900, y: 0 } },
      { id: 2, owner: 1, pos: { x: 700, y: 300 }, vel: { x: -900, y: 0 } },
    ];
    const buf = new InterpolationBuffer(100);
    buf.push(a, 1000);
    buf.push(b, 1066);
    const s = buf.sample(1133); // halfway
    expect(s!.projectiles.find((p) => p.id === 1)!.pos.x).toBeCloseTo(130, 3);
    expect(s!.projectiles.find((p) => p.id === 2)!.pos).toEqual({ x: 700, y: 300 });
  });
});
