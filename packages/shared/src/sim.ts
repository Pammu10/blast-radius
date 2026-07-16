import { cloneState, resetPlayersForRound } from './state';
import type { GameState, PlayerState } from './state';
import type { InputCommand } from './input';
import {
  ARENA_H, ARENA_W, COUNTDOWN_TICKS, OBSTACLES, PLAYER_ACCEL, PLAYER_FRICTION,
  PLAYER_MAX_SPEED, PLAYER_RADIUS, TICK_RATE,
} from './constants';

const DT = 1 / TICK_RATE;

export type TickInputs = [InputCommand | null, InputCommand | null];

export function step(state: GameState, inputs: TickInputs): GameState {
  const s = cloneState(state);
  s.tick += 1;

  if (s.phase === 'countdown' || s.phase === 'round_over') {
    s.countdown -= 1;
    if (s.countdown <= 0) {
      resetPlayersForRound(s);
      s.phase = 'playing';
    }
    return s;
  }
  if (s.phase !== 'playing') return s;

  for (const p of s.players) {
    const input = inputs[p.id];
    if (input && p.alive) applyMovement(p, input);
  }
  return s;
}

/** Match/rematch start: freeze everyone at spawns for the countdown. */
export function beginCountdown(state: GameState): void {
  state.phase = 'countdown';
  state.countdown = COUNTDOWN_TICKS;
  resetPlayersForRound(state);
}

function applyMovement(p: PlayerState, input: InputCommand): void {
  const b = input.buttons;
  let ax = (b.right ? 1 : 0) - (b.left ? 1 : 0);
  let ay = (b.down ? 1 : 0) - (b.up ? 1 : 0);
  if (ax !== 0 || ay !== 0) {
    const len = Math.hypot(ax, ay);
    ax /= len;
    ay /= len;
    p.vel.x += ax * PLAYER_ACCEL * DT;
    p.vel.y += ay * PLAYER_ACCEL * DT;
  }
  const damp = Math.max(0, 1 - PLAYER_FRICTION * DT);
  p.vel.x *= damp;
  p.vel.y *= damp;
  const speed = Math.hypot(p.vel.x, p.vel.y);
  if (speed > PLAYER_MAX_SPEED) {
    p.vel.x *= PLAYER_MAX_SPEED / speed;
    p.vel.y *= PLAYER_MAX_SPEED / speed;
  }
  p.pos.x += p.vel.x * DT;
  resolveCollisions(p, 'x');
  p.pos.y += p.vel.y * DT;
  resolveCollisions(p, 'y');
  p.aimAngle = input.aimAngle;
}

function resolveCollisions(p: PlayerState, axis: 'x' | 'y'): void {
  if (axis === 'x') {
    p.pos.x = Math.min(ARENA_W - PLAYER_RADIUS, Math.max(PLAYER_RADIUS, p.pos.x));
  } else {
    p.pos.y = Math.min(ARENA_H - PLAYER_RADIUS, Math.max(PLAYER_RADIUS, p.pos.y));
  }
  for (const r of OBSTACLES) {
    const cx = Math.min(r.x + r.w, Math.max(r.x, p.pos.x));
    const cy = Math.min(r.y + r.h, Math.max(r.y, p.pos.y));
    const dx = p.pos.x - cx;
    const dy = p.pos.y - cy;
    if (dx * dx + dy * dy >= PLAYER_RADIUS * PLAYER_RADIUS) continue;
    if (axis === 'x') {
      p.pos.x = p.vel.x > 0 ? r.x - PLAYER_RADIUS : r.x + r.w + PLAYER_RADIUS;
      p.vel.x = 0;
    } else {
      p.pos.y = p.vel.y > 0 ? r.y - PLAYER_RADIUS : r.y + r.h + PLAYER_RADIUS;
      p.vel.y = 0;
    }
  }
}
