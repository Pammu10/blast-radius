import { cloneState, resetPlayersForRound } from './state';
import type { GameState, PlayerState, PlayerId, Projectile, Vec2 } from './state';
import type { InputCommand } from './input';
import {
  ARENA_H, ARENA_W, COUNTDOWN_TICKS, FIRE_COOLDOWN_TICKS, OBSTACLES, PLAYER_ACCEL,
  PLAYER_FRICTION, PLAYER_MAX_SPEED, PLAYER_RADIUS, PROJECTILE_RADIUS,
  PROJECTILE_SPEED, ROUNDS_TO_WIN, TICK_RATE,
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
    if (p.fireCooldown > 0) p.fireCooldown -= 1;
    const input = inputs[p.id];
    if (input && p.alive) {
      applyMovement(p, input);
      if (input.fire && p.fireCooldown === 0) fireProjectile(s, p);
    }
  }
  stepProjectiles(s);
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

function fireProjectile(s: GameState, p: PlayerState): void {
  const dir = { x: Math.cos(p.aimAngle), y: Math.sin(p.aimAngle) };
  const start = PLAYER_RADIUS + PROJECTILE_RADIUS + 1;
  s.projectiles.push({
    id: s.nextProjectileId++,
    owner: p.id,
    pos: { x: p.pos.x + dir.x * start, y: p.pos.y + dir.y * start },
    vel: { x: dir.x * PROJECTILE_SPEED, y: dir.y * PROJECTILE_SPEED },
  });
  p.fireCooldown = FIRE_COOLDOWN_TICKS;
}

function stepProjectiles(s: GameState): void {
  const surviving: Projectile[] = [];
  for (const proj of s.projectiles) {
    // A kill ends the round mid-tick: the earliest-fired projectile wins a
    // same-tick trade, and every later shot is discarded below.
    if (s.phase !== 'playing') break;
    proj.pos.x += proj.vel.x * DT;
    proj.pos.y += proj.vel.y * DT;
    if (proj.pos.x < 0 || proj.pos.x > ARENA_W || proj.pos.y < 0 || proj.pos.y > ARENA_H) continue;
    if (OBSTACLES.some((r) => circleIntersectsRect(proj.pos, PROJECTILE_RADIUS, r))) continue;
    const target = s.players[proj.owner === 0 ? 1 : 0];
    const rr = PLAYER_RADIUS + PROJECTILE_RADIUS;
    if (target.alive && dist2(proj.pos, target.pos) < rr * rr) {
      damage(s, target.id);
      continue;
    }
    surviving.push(proj);
  }
  s.projectiles = s.phase === 'playing' ? surviving : [];
}

function damage(s: GameState, victim: PlayerId): void {
  const p = s.players[victim];
  p.hp -= 1;
  if (p.hp > 0) return;
  p.alive = false;
  const killer: PlayerId = victim === 0 ? 1 : 0;
  s.roundWins[killer] += 1;
  if (s.roundWins[killer] >= ROUNDS_TO_WIN) {
    s.phase = 'match_over';
    s.winner = killer;
  } else {
    s.phase = 'round_over';
    s.countdown = COUNTDOWN_TICKS;
  }
}

function circleIntersectsRect(c: Vec2, radius: number, r: { x: number; y: number; w: number; h: number }): boolean {
  const cx = Math.min(r.x + r.w, Math.max(r.x, c.x));
  const cy = Math.min(r.y + r.h, Math.max(r.y, c.y));
  const dx = c.x - cx;
  const dy = c.y - cy;
  return dx * dx + dy * dy < radius * radius;
}

function dist2(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/** Sampled raycast against obstacle rects; used by the bot's aim gate. */
export function hasLineOfSight(a: Vec2, b: Vec2): boolean {
  const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 20));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const px = a.x + (b.x - a.x) * t;
    const py = a.y + (b.y - a.y) * t;
    if (OBSTACLES.some((r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h)) {
      return false;
    }
  }
  return true;
}
