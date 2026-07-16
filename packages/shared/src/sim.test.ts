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

import { FIRE_COOLDOWN_TICKS, MAX_HP, PROJECTILE_SPEED, ROUNDS_TO_WIN } from './constants';
import { hasLineOfSight } from './sim';

describe('step: projectiles', () => {
  it('fire spawns one projectile and starts the cooldown', () => {
    const s = step(playingState(), [cmd({ fire: true, aimAngle: 0 }), null]);
    expect(s.projectiles).toHaveLength(1);
    expect(s.projectiles[0].owner).toBe(0);
    expect(s.projectiles[0].vel.x).toBeCloseTo(PROJECTILE_SPEED);
    expect(s.players[0].fireCooldown).toBe(FIRE_COOLDOWN_TICKS);
  });

  it('cannot fire again until the cooldown expires', () => {
    // Aim up: the column above spawn is obstacle-free, so the first shot
    // outlives the cooldown window (a rightward shot hits OBSTACLES[2]).
    const up = cmd({ fire: true, aimAngle: -Math.PI / 2 });
    let s = step(playingState(), [up, null]);
    s = run(s, [up, null], FIRE_COOLDOWN_TICKS - 1);
    expect(s.projectiles.length).toBe(1);
    s = step(s, [up, null]);
    expect(s.projectiles.length).toBe(2);
  });

  it('projectiles move and despawn off-arena', () => {
    let s = step(playingState(), [cmd({ fire: true, aimAngle: Math.PI }), null]);
    const x0 = s.projectiles[0].pos.x;
    s = step(s, [null, null]);
    expect(s.projectiles[0].pos.x).toBeLessThan(x0);
    s = run(s, [null, null], 60);
    expect(s.projectiles).toHaveLength(0);
  });

  it('projectiles are absorbed by obstacles', () => {
    const s0 = playingState();
    s0.players[0].pos = { x: 300, y: 450 }; // OBSTACLES[2] center is (410, 450)
    let s = step(s0, [cmd({ fire: true, aimAngle: 0 }), null]);
    s = run(s, [null, null], 10);
    expect(s.projectiles).toHaveLength(0);
    expect(s.players[1].hp).toBe(MAX_HP);
  });
});

describe('step: damage and rounds', () => {
  /** Point-blank shot from p0 at p1: p0 stands just left of p1 aiming right. */
  function shoot(s: ReturnType<typeof playingState>) {
    s.players[0].pos = { x: s.players[1].pos.x - 100, y: s.players[1].pos.y };
    let out = step(s, [cmd({ fire: true, aimAngle: 0 }), null]);
    out = run(out, [null, null], 5);
    return out;
  }

  it('a hit removes 1 hp and the projectile', () => {
    const s = shoot(playingState());
    expect(s.players[1].hp).toBe(MAX_HP - 1);
    expect(s.projectiles).toHaveLength(0);
  });

  it('a kill ends the round and scores it', () => {
    const s0 = playingState();
    s0.players[1].hp = 1;
    const s = shoot(s0);
    expect(s.players[1].alive).toBe(false);
    expect(s.roundWins).toEqual([1, 0]);
    expect(s.phase).toBe('round_over');
  });

  it('after round_over countdown, players reset and play resumes', () => {
    const s0 = playingState();
    s0.players[1].hp = 1;
    let s = shoot(s0);
    s = run(s, [null, null], s.countdown);
    expect(s.phase).toBe('playing');
    expect(s.players[1].alive).toBe(true);
    expect(s.players[1].hp).toBe(MAX_HP);
    expect(s.roundWins).toEqual([1, 0]);
  });

  it('the deciding round win ends the match', () => {
    const s0 = playingState();
    s0.roundWins = [ROUNDS_TO_WIN - 1, 0];
    s0.players[1].hp = 1;
    const s = shoot(s0);
    expect(s.phase).toBe('match_over');
    expect(s.winner).toBe(0);
  });

  it('a same-tick mutual trade scores exactly one round', () => {
    const s0 = playingState();
    s0.players[0].hp = 1;
    s0.players[1].hp = 1;
    s0.players[0].pos = { x: 700, y: 80 }; // open lane above the top obstacle
    s0.players[1].pos = { x: 800, y: 80 };
    let s = step(s0, [
      cmd({ fire: true, aimAngle: 0 }),
      cmd({ fire: true, aimAngle: Math.PI }),
    ]);
    s = run(s, [null, null], 5);
    expect(s.roundWins[0] + s.roundWins[1]).toBe(1);
    expect(s.players[0].alive !== s.players[1].alive).toBe(true);
    expect(s.phase).toBe('round_over');
    expect(s.projectiles).toHaveLength(0);
  });

  it('dead players do not move or fire', () => {
    const s0 = playingState();
    s0.players[1].alive = false;
    s0.phase = 'playing';
    const s = step(s0, [null, cmd({ buttons: { left: true } as never, fire: true })]);
    expect(s.players[1].pos).toEqual(s0.players[1].pos);
    expect(s.projectiles).toHaveLength(0);
  });
});

describe('hasLineOfSight', () => {
  it('is true across open space and false through a wall', () => {
    expect(hasLineOfSight({ x: 200, y: 100 }, { x: 600, y: 100 })).toBe(true);
    // OBSTACLES[2] = { x: 380, y: 380, w: 60, h: 140 } sits between these:
    expect(hasLineOfSight({ x: 300, y: 450 }, { x: 500, y: 450 })).toBe(false);
  });
});
