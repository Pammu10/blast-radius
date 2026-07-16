import { describe, expect, it } from 'vitest';
import { createInitialState } from './state';
import { nullInput, type InputCommand } from './input';
import { step, beginCountdown, type TickInputs } from './sim';
import {
  ARENA_W, COUNTDOWN_TICKS, OBSTACLES, PLAYER_RADIUS, SPAWN_POINTS,
} from './constants';

function cmd(partial: Partial<InputCommand> = {}): InputCommand {
  return { ...nullInput(), ...partial, buttons: { ...nullInput().buttons, ...(partial.buttons ?? {}) } };
}

function playingState() {
  const s = createInitialState();
  beginCountdown(s);
  s.phase = 'playing';
  s.countdown = 0;
  return s;
}

function run(s: ReturnType<typeof createInitialState>, inputs: TickInputs, ticks: number) {
  for (let i = 0; i < ticks; i++) s = step(s, inputs);
  return s;
}

describe('step: phases', () => {
  it('does not move players while waiting', () => {
    const s = step(createInitialState(), [cmd({ buttons: { right: true } as never }), null]);
    expect(s.players[0].pos).toEqual(SPAWN_POINTS[0]);
    expect(s.tick).toBe(1);
  });

  it('beginCountdown then COUNTDOWN_TICKS ticks reaches playing', () => {
    const s0 = createInitialState();
    beginCountdown(s0);
    expect(s0.phase).toBe('countdown');
    const s = run(s0, [null, null], COUNTDOWN_TICKS);
    expect(s.phase).toBe('playing');
  });

  it('does not mutate its input state', () => {
    const s0 = playingState();
    const before = JSON.stringify(s0);
    step(s0, [cmd({ buttons: { right: true } as never }), null]);
    expect(JSON.stringify(s0)).toBe(before);
  });
});

describe('step: movement', () => {
  it('holding right moves player 0 right and accelerates', () => {
    const s0 = playingState();
    const s1 = run(s0, [cmd({ buttons: { right: true } as never }), null], 10);
    expect(s1.players[0].pos.x).toBeGreaterThan(SPAWN_POINTS[0].x + 20);
    expect(s1.players[0].pos.y).toBeCloseTo(SPAWN_POINTS[0].y, 5);
    expect(s1.players[1].pos).toEqual(SPAWN_POINTS[1]);
  });

  it('releasing input brings the player to a stop (friction)', () => {
    let s = run(playingState(), [cmd({ buttons: { right: true } as never }), null], 10);
    s = run(s, [cmd(), null], 90);
    expect(Math.hypot(s.players[0].vel.x, s.players[0].vel.y)).toBeLessThan(1);
  });

  it('cannot leave the arena', () => {
    const s = run(playingState(), [cmd({ buttons: { right: true } as never }), null], 300);
    expect(s.players[0].pos.x).toBeLessThanOrEqual(ARENA_W - PLAYER_RADIUS);
  });

  it('is blocked by obstacles', () => {
    const s0 = playingState();
    const wall = OBSTACLES[2]; // { x: 380, y: 380, w: 60, h: 140 }
    s0.players[0].pos = { x: wall.x - PLAYER_RADIUS - 40, y: wall.y + wall.h / 2 };
    const s = run(s0, [cmd({ buttons: { right: true } as never }), null], 60);
    expect(s.players[0].pos.x).toBeLessThanOrEqual(wall.x - PLAYER_RADIUS + 0.01);
  });

  it('applies aim angle from input', () => {
    const s = step(playingState(), [cmd({ aimAngle: 1.25 }), null]);
    expect(s.players[0].aimAngle).toBe(1.25);
  });
});
