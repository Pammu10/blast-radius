import type { Rect, Vec2 } from './state';

export const TICK_RATE = 30;
export const TICK_MS = 1000 / TICK_RATE;
export const SNAPSHOT_EVERY = 2;
export const MAX_CATCHUP_TICKS = 5;
export const INPUT_QUEUE_CAP = 4; // server-side per-player input queue depth

export const ARENA_W = 1600;
export const ARENA_H = 900;

export const PLAYER_RADIUS = 24;
export const PLAYER_ACCEL = 2400;      // units/s^2
export const PLAYER_MAX_SPEED = 420;   // units/s
export const PLAYER_FRICTION = 6;      // 1/s damping

export const PROJECTILE_SPEED = 900;
export const PROJECTILE_RADIUS = 6;
export const FIRE_COOLDOWN_TICKS = 10; // 3 shots/sec at 30 Hz

export const MAX_HP = 3;
export const ROUNDS_TO_WIN = 5;
export const COUNTDOWN_TICKS = 60;     // 2 s at 30 Hz
export const FORFEIT_TICKS = 30 * TICK_RATE; // 30 s of pause before forfeit

export const SPAWN_POINTS: [Vec2, Vec2] = [
  { x: 200, y: 450 },
  { x: 1400, y: 450 },
];

export const OBSTACLES: Rect[] = [
  { x: 700, y: 120, w: 200, h: 60 },
  { x: 700, y: 720, w: 200, h: 60 },
  { x: 380, y: 380, w: 60, h: 140 },
  { x: 1160, y: 380, w: 60, h: 140 },
];
