# Blast Radius Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A 2-player top-down arena duel synced over WebSockets with a fixed-timestep authoritative server, client-side prediction, server reconciliation, and snapshot interpolation.

**Architecture:** pnpm monorepo with three packages. `@blast/shared` holds a pure deterministic simulation (`step(state, inputs)`) plus all protocol types; `@blast/server` runs rooms at a 30 Hz fixed tick and broadcasts 15 Hz snapshots; `@blast/client` (Vite, no framework) predicts the local player by running the same shared sim, reconciles against snapshots by replaying pending inputs, and interpolates remote entities ~100 ms in the past.

**Tech Stack:** TypeScript 5.5 (strict, ESM), Node 22, `ws`, Vite 5, Vitest 2, tsx. No other runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-07-15-arena-duel-design.md`

## Global Constraints

- Node >= 22, pnpm >= 9. `"type": "module"` in every package.json.
- TypeScript strict mode everywhere; `moduleResolution: "bundler"`; extensionless relative imports.
- Runtime dependencies: `ws` in server only. Shared and client have zero runtime deps.
- Server tick rate **30 Hz** (`TICK_RATE = 30`); snapshots every **2nd tick** (`SNAPSHOT_EVERY = 2`); catch-up capped at **5 ticks** (`MAX_CATCHUP_TICKS = 5`); interpolation delay **100 ms**.
- All gameplay numbers live in `packages/shared/src/constants.ts` — no magic numbers in server or client code.
- `packages/shared/src/sim.ts` stays pure: no `Date.now()`, no `Math.random()`, no DOM/Node APIs.
- Arena is 1600×900 logical units; 3 HP; first to 5 rounds; 2 s countdowns.
- Tests run with `pnpm vitest run <path>` from the repo root.
- Commit after every task (messages given per task).

## File Structure

```
multiplayer/
├── package.json  pnpm-workspace.yaml  tsconfig.base.json  vitest.config.ts  .gitignore
├── docs/superpowers/{specs,plans}/
└── packages/
    ├── shared/            # pure sim + protocol (zero deps)
    │   └── src/ constants.ts  state.ts  input.ts  sim.ts  protocol.ts  index.ts  (+ *.test.ts)
    ├── server/            # Node + ws
    │   └── src/ room.ts  lobby.ts  bot.ts  app.ts  index.ts  (+ *.test.ts)
    └── client/            # Vite vanilla TS
        ├── index.html  src/style.css
        └── src/ net.ts  predict.ts  interp.ts  controls.ts  render.ts  screens.ts  game.ts  main.ts  (+ *.test.ts)
```

Responsibilities: `state.ts` = types + state constructors; `sim.ts` = the tick function and geometry helpers; `protocol.ts` = message unions + validating parser; `room.ts` = authoritative match loop; `lobby.ts` = room codes; `bot.ts` = rule-based opponent; `app.ts` = HTTP+WS wiring (testable, no `listen`); `net.ts` = socket + lag shim; `predict.ts` = prediction/reconciliation; `interp.ts` = snapshot interpolation; `game.ts` = client orchestration.

---

### Task 1: Monorepo scaffold

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.config.ts`, `.gitignore`
- Create: `packages/shared/package.json`, `packages/shared/tsconfig.json`
- Test: `packages/shared/src/smoke.test.ts`

**Interfaces:**
- Consumes: nothing (first task).
- Produces: a workspace where `pnpm vitest run` executes TS tests in any package; `@blast/shared` importable by name from sibling packages (its `main` points at `src/index.ts`, so no build step exists anywhere).

- [ ] **Step 1: Write workspace files**

`package.json`:
```json
{
  "name": "blast-radius",
  "private": true,
  "type": "module",
  "engines": { "node": ">=22" },
  "scripts": {
    "test": "vitest run",
    "build": "pnpm --filter @blast/client build",
    "dev:server": "pnpm --filter @blast/server dev",
    "dev:client": "pnpm --filter @blast/client dev",
    "start": "pnpm --filter @blast/server start"
  },
  "devDependencies": {
    "@types/node": "^22.5.0",
    "tsx": "^4.19.0",
    "typescript": "^5.5.4",
    "vitest": "^2.1.9"
  }
}
```

`pnpm-workspace.yaml`:
```yaml
packages:
  - 'packages/*'
```

`tsconfig.base.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true,
    "types": []
  }
}
```

`vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['packages/**/src/**/*.test.ts'] },
});
```

`.gitignore`:
```
node_modules/
dist/
*.local
.env
```

`packages/shared/package.json`:
```json
{
  "name": "@blast/shared",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "main": "./src/index.ts",
  "scripts": { "typecheck": "tsc" }
}
```

`packages/shared/tsconfig.json`:
```json
{ "extends": "../../tsconfig.base.json", "include": ["src"] }
```

- [ ] **Step 2: Write the smoke test**

`packages/shared/src/smoke.test.ts`:
```ts
import { describe, expect, it } from 'vitest';

describe('toolchain', () => {
  it('runs typescript tests', () => {
    expect(1 + 1).toBe(2);
  });
});
```

- [ ] **Step 3: Install and run**

Run: `pnpm install && pnpm vitest run`
Expected: 1 test file, 1 passed.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "chore: pnpm monorepo scaffold with vitest"
```

---

### Task 2: Shared — constants and game state

**Files:**
- Create: `packages/shared/src/constants.ts`, `packages/shared/src/state.ts`, `packages/shared/src/index.ts`
- Delete: `packages/shared/src/smoke.test.ts`
- Test: `packages/shared/src/state.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: all state types (`Vec2`, `Rect`, `PlayerId`, `Phase`, `PlayerState`, `Projectile`, `GameState`), `createInitialState(): GameState`, `cloneState(s: GameState): GameState`, `resetPlayersForRound(s: GameState): void`, and every gameplay constant. Later tasks import ONLY via `@blast/shared` (the `index.ts` barrel) or relative paths inside shared.

- [ ] **Step 1: Write the failing test**

`packages/shared/src/state.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { createInitialState, cloneState, resetPlayersForRound } from './state';
import { MAX_HP, SPAWN_POINTS } from './constants';

describe('createInitialState', () => {
  it('starts waiting with two full-hp players at their spawns', () => {
    const s = createInitialState();
    expect(s.phase).toBe('waiting');
    expect(s.tick).toBe(0);
    expect(s.players[0].pos).toEqual(SPAWN_POINTS[0]);
    expect(s.players[1].pos).toEqual(SPAWN_POINTS[1]);
    expect(s.players[0].hp).toBe(MAX_HP);
    expect(s.players[1].alive).toBe(true);
    expect(s.projectiles).toEqual([]);
    expect(s.roundWins).toEqual([0, 0]);
    expect(s.winner).toBeNull();
  });
});

describe('cloneState', () => {
  it('deep-copies so mutations do not leak', () => {
    const a = createInitialState();
    const b = cloneState(a);
    b.players[0].pos.x = 999;
    b.projectiles.push({ id: 1, owner: 0, pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } });
    expect(a.players[0].pos.x).toBe(SPAWN_POINTS[0].x);
    expect(a.projectiles).toHaveLength(0);
  });
});

describe('resetPlayersForRound', () => {
  it('restores spawns, hp, and clears projectiles but keeps score', () => {
    const s = createInitialState();
    s.players[0].pos = { x: 5, y: 5 };
    s.players[0].hp = 1;
    s.players[1].alive = false;
    s.roundWins = [2, 1];
    s.projectiles.push({ id: 7, owner: 1, pos: { x: 1, y: 1 }, vel: { x: 0, y: 0 } });
    resetPlayersForRound(s);
    expect(s.players[0].pos).toEqual(SPAWN_POINTS[0]);
    expect(s.players[0].hp).toBe(MAX_HP);
    expect(s.players[1].alive).toBe(true);
    expect(s.projectiles).toEqual([]);
    expect(s.roundWins).toEqual([2, 1]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/shared/src/state.test.ts`
Expected: FAIL — cannot resolve `./state`.

- [ ] **Step 3: Implement**

`packages/shared/src/constants.ts`:
```ts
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
```

`packages/shared/src/state.ts`:
```ts
import { MAX_HP, SPAWN_POINTS } from './constants';

export interface Vec2 { x: number; y: number; }
export interface Rect { x: number; y: number; w: number; h: number; }
export type PlayerId = 0 | 1;
export type Phase = 'waiting' | 'countdown' | 'playing' | 'round_over' | 'match_over';

export interface PlayerState {
  id: PlayerId;
  pos: Vec2;
  vel: Vec2;
  aimAngle: number;
  hp: number;
  alive: boolean;
  fireCooldown: number;
}

export interface Projectile {
  id: number;
  owner: PlayerId;
  pos: Vec2;
  vel: Vec2;
}

export interface GameState {
  tick: number;
  phase: Phase;
  countdown: number;
  players: [PlayerState, PlayerState];
  projectiles: Projectile[];
  nextProjectileId: number;
  roundWins: [number, number];
  winner: PlayerId | null;
}

function spawnPlayer(id: PlayerId): PlayerState {
  return {
    id,
    pos: { ...SPAWN_POINTS[id] },
    vel: { x: 0, y: 0 },
    aimAngle: id === 0 ? 0 : Math.PI,
    hp: MAX_HP,
    alive: true,
    fireCooldown: 0,
  };
}

export function createInitialState(): GameState {
  return {
    tick: 0,
    phase: 'waiting',
    countdown: 0,
    players: [spawnPlayer(0), spawnPlayer(1)],
    projectiles: [],
    nextProjectileId: 1,
    roundWins: [0, 0],
    winner: null,
  };
}

export function resetPlayersForRound(state: GameState): void {
  state.players = [spawnPlayer(0), spawnPlayer(1)];
  state.projectiles = [];
}

/** JSON round-trip: doubles as the serialization guarantee for snapshots. */
export function cloneState(state: GameState): GameState {
  return JSON.parse(JSON.stringify(state)) as GameState;
}
```

`packages/shared/src/index.ts`:
```ts
export * from './constants';
export * from './state';
```

Delete `packages/shared/src/smoke.test.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run packages/shared/src/state.test.ts`
Expected: 3 passed.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(shared): game state types, constants, initial state"
```

---

### Task 3: Shared — inputs, movement, collision, phase machine

**Files:**
- Create: `packages/shared/src/input.ts`, `packages/shared/src/sim.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/sim.test.ts`

**Interfaces:**
- Consumes: `GameState`, `cloneState`, `resetPlayersForRound`, constants (Task 2).
- Produces: `Buttons`, `InputCommand { seq, tick, buttons, aimAngle, fire }`, `nullInput(): InputCommand`, `TickInputs = [InputCommand | null, InputCommand | null]`, `step(state: GameState, inputs: TickInputs): GameState` (pure — returns a new state), `beginCountdown(state: GameState): void` (mutates). Projectile behavior is added in Task 4; this task's `step` handles phases and movement only.

- [ ] **Step 1: Write the failing test**

`packages/shared/src/sim.test.ts`:
```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/shared/src/sim.test.ts`
Expected: FAIL — cannot resolve `./input` / `./sim`.

- [ ] **Step 3: Implement**

`packages/shared/src/input.ts`:
```ts
export interface Buttons { up: boolean; down: boolean; left: boolean; right: boolean; }

export interface InputCommand {
  seq: number;
  tick: number;
  buttons: Buttons;
  aimAngle: number;
  fire: boolean;
}

export function nullInput(): InputCommand {
  return {
    seq: 0,
    tick: 0,
    buttons: { up: false, down: false, left: false, right: false },
    aimAngle: 0,
    fire: false,
  };
}
```

`packages/shared/src/sim.ts`:
```ts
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
```

Append to `packages/shared/src/index.ts`:
```ts
export * from './input';
export * from './sim';
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run packages/shared/src/sim.test.ts`
Expected: 8 passed.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(shared): fixed-timestep sim with movement, collision, phases"
```

---
### Task 4: Shared — projectiles, damage, rounds, line of sight

**Files:**
- Modify: `packages/shared/src/sim.ts`
- Test: `packages/shared/src/sim.test.ts` (append)

**Interfaces:**
- Consumes: everything from Tasks 2–3.
- Produces: firing/damage/round logic inside `step` (same signature), plus `hasLineOfSight(a: Vec2, b: Vec2): boolean` (used by the bot in Task 9). Round flow: kill → `round_over` (+`countdown = COUNTDOWN_TICKS`) → auto-reset → `playing`; 5th round win → `match_over` + `winner`.

- [ ] **Step 1: Write the failing tests**

Append to `packages/shared/src/sim.test.ts`:
```ts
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
```

- [ ] **Step 2: Run tests to verify the new ones fail**

Run: `pnpm vitest run packages/shared/src/sim.test.ts`
Expected: Task 3 tests pass; new tests FAIL (`hasLineOfSight` not exported, no projectiles spawned).

- [ ] **Step 3: Implement**

In `packages/shared/src/sim.ts`, add imports:
```ts
import type { GameState, PlayerState, PlayerId, Projectile, Vec2 } from './state';
import {
  ARENA_H, ARENA_W, COUNTDOWN_TICKS, FIRE_COOLDOWN_TICKS, OBSTACLES, PLAYER_ACCEL,
  PLAYER_FRICTION, PLAYER_MAX_SPEED, PLAYER_RADIUS, PROJECTILE_RADIUS,
  PROJECTILE_SPEED, ROUNDS_TO_WIN, TICK_RATE,
} from './constants';
```

Replace the `playing` branch of `step` with:
```ts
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
```

Add below `resolveCollisions`:
```ts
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm vitest run packages/shared/src/sim.test.ts`
Expected: all pass (19 tests).

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(shared): projectiles, damage, round/match state machine"
```

---

### Task 5: Shared — determinism guarantee

**Files:**
- Test: `packages/shared/src/determinism.test.ts`

**Interfaces:**
- Consumes: `step`, `beginCountdown`, `createInitialState`, `nullInput`.
- Produces: a regression net proving the sim is a pure deterministic function — the property prediction and reconciliation depend on.

- [ ] **Step 1: Write the test**

`packages/shared/src/determinism.test.ts`:
```ts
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
```

- [ ] **Step 2: Run the test**

Run: `pnpm vitest run packages/shared/src/determinism.test.ts`
Expected: 2 passed. (If the first fails, the sim has hidden nondeterminism — find and remove it before proceeding; do not weaken the test.)

- [ ] **Step 3: Commit**

```bash
git add -A
git commit -m "test(shared): determinism guarantee for the simulation"
```

---

### Task 6: Shared — protocol messages and validating parser

**Files:**
- Create: `packages/shared/src/protocol.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/protocol.test.ts`

**Interfaces:**
- Consumes: `InputCommand`, `GameState`, `PlayerId`.
- Produces:
  - `ClientMsg` union: `create_room {vsBot}`, `join_room {code}`, `rejoin {code, token}`, `input {inputs: InputCommand[]}`, `rematch`.
  - `ServerMsg` union: `room_created {code, playerId, token}`, `joined {code, playerId, token}`, `opponent_joined`, `opponent_left`, `rejoined {playerId, state}`, `snapshot {serverTick, lastProcessedSeq: [number, number], state}`, `round_over {roundWins}`, `match_over {winner}`, `error {message}`.
  - `parseClientMsg(raw: string): ClientMsg | null` — the server's ONLY deserialization path; returns null on anything malformed; normalizes aim angles, coerces booleans, caps input bundles at 5.

- [ ] **Step 1: Write the failing test**

`packages/shared/src/protocol.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { parseClientMsg } from './protocol';
import { nullInput } from './input';

const validInput = { ...nullInput(), seq: 1, tick: 1 };

describe('parseClientMsg', () => {
  it('rejects garbage', () => {
    expect(parseClientMsg('not json')).toBeNull();
    expect(parseClientMsg('42')).toBeNull();
    expect(parseClientMsg('{"t":"nope"}')).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'input' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'input', inputs: [] }))).toBeNull();
  });

  it('parses create/join/rejoin/rematch and uppercases codes', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'create_room', vsBot: true })))
      .toEqual({ t: 'create_room', vsBot: true });
    expect(parseClientMsg(JSON.stringify({ t: 'create_room' })))
      .toEqual({ t: 'create_room', vsBot: false });
    expect(parseClientMsg(JSON.stringify({ t: 'join_room', code: 'tiger-mango' })))
      .toEqual({ t: 'join_room', code: 'TIGER-MANGO' });
    expect(parseClientMsg(JSON.stringify({ t: 'rejoin', code: 'a-b', token: 'tok' })))
      .toEqual({ t: 'rejoin', code: 'A-B', token: 'tok' });
    expect(parseClientMsg(JSON.stringify({ t: 'rematch' }))).toEqual({ t: 'rematch' });
  });

  it('parses a valid input bundle', () => {
    const msg = parseClientMsg(JSON.stringify({ t: 'input', inputs: [validInput] }));
    expect(msg).toEqual({ t: 'input', inputs: [validInput] });
  });

  it('rejects oversized bundles and invalid commands', () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ ...validInput, seq: i + 1 }));
    expect(parseClientMsg(JSON.stringify({ t: 'input', inputs: six }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'input', inputs: [{ ...validInput, seq: -1 }] }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'input', inputs: [{ ...validInput, seq: 1.5 }] }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'input', inputs: [{ ...validInput, aimAngle: 'x' }] }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'input', inputs: [{ ...validInput, aimAngle: Infinity }] }))).toBeNull();
  });

  it('normalizes aim angle and coerces non-boolean flags', () => {
    const msg = parseClientMsg(JSON.stringify({
      t: 'input',
      inputs: [{ ...validInput, aimAngle: Math.PI * 5, fire: 'yes', buttons: { up: 1, down: false, left: false, right: false } }],
    }));
    expect(msg?.t).toBe('input');
    if (msg?.t !== 'input') return;
    // atan2 normalization may land on +PI or -PI; both are correct.
    expect(Math.abs(msg.inputs[0].aimAngle)).toBeCloseTo(Math.PI, 5);
    expect(msg.inputs[0].fire).toBe(false);
    expect(msg.inputs[0].buttons.up).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/shared/src/protocol.test.ts`
Expected: FAIL — cannot resolve `./protocol`.

- [ ] **Step 3: Implement**

`packages/shared/src/protocol.ts`:
```ts
import type { InputCommand } from './input';
import type { GameState, PlayerId } from './state';

export type ClientMsg =
  | { t: 'create_room'; vsBot: boolean }
  | { t: 'join_room'; code: string }
  | { t: 'rejoin'; code: string; token: string }
  | { t: 'input'; inputs: InputCommand[] }
  | { t: 'rematch' };

export type ServerMsg =
  | { t: 'room_created'; code: string; playerId: PlayerId; token: string }
  | { t: 'joined'; code: string; playerId: PlayerId; token: string }
  | { t: 'opponent_joined' }
  | { t: 'opponent_left' }
  | { t: 'rejoined'; playerId: PlayerId; state: GameState }
  | { t: 'snapshot'; serverTick: number; lastProcessedSeq: [number, number]; state: GameState }
  | { t: 'round_over'; roundWins: [number, number] }
  | { t: 'match_over'; winner: PlayerId }
  | { t: 'error'; message: string };

const MAX_INPUTS_PER_MSG = 5;
const MAX_CODE_LEN = 32;
const MAX_TOKEN_LEN = 64;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function parseInputCommand(v: unknown): InputCommand | null {
  if (!isRecord(v)) return null;
  const { seq, tick, buttons, aimAngle, fire } = v;
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) return null;
  if (typeof tick !== 'number' || !Number.isInteger(tick) || tick < 0) return null;
  if (typeof aimAngle !== 'number' || !Number.isFinite(aimAngle)) return null;
  if (!isRecord(buttons)) return null;
  return {
    seq,
    tick,
    aimAngle: Math.atan2(Math.sin(aimAngle), Math.cos(aimAngle)),
    fire: fire === true,
    buttons: {
      up: buttons.up === true,
      down: buttons.down === true,
      left: buttons.left === true,
      right: buttons.right === true,
    },
  };
}

export function parseClientMsg(raw: string): ClientMsg | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(v)) return null;
  switch (v.t) {
    case 'create_room':
      return { t: 'create_room', vsBot: v.vsBot === true };
    case 'join_room':
      if (typeof v.code !== 'string' || v.code.length === 0 || v.code.length > MAX_CODE_LEN) return null;
      return { t: 'join_room', code: v.code.toUpperCase() };
    case 'rejoin':
      if (typeof v.code !== 'string' || v.code.length === 0 || v.code.length > MAX_CODE_LEN) return null;
      if (typeof v.token !== 'string' || v.token.length === 0 || v.token.length > MAX_TOKEN_LEN) return null;
      return { t: 'rejoin', code: v.code.toUpperCase(), token: v.token };
    case 'input': {
      if (!Array.isArray(v.inputs) || v.inputs.length === 0 || v.inputs.length > MAX_INPUTS_PER_MSG) return null;
      const inputs: InputCommand[] = [];
      for (const item of v.inputs) {
        const cmd = parseInputCommand(item);
        if (!cmd) return null;
        inputs.push(cmd);
      }
      return { t: 'input', inputs };
    }
    case 'rematch':
      return { t: 'rematch' };
    default:
      return null;
  }
}
```

Append to `packages/shared/src/index.ts`:
```ts
export * from './protocol';
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run packages/shared/src/protocol.test.ts`
Expected: 5 passed. Also run `pnpm vitest run` — everything still green.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(shared): typed protocol with validating parser"
```

---
### Task 7: Server — Room (authoritative tick loop)

**Files:**
- Create: `packages/server/package.json`, `packages/server/tsconfig.json`, `packages/server/src/room.ts`
- Test: `packages/server/src/room.test.ts`

**Interfaces:**
- Consumes: `@blast/shared` (`step`, `beginCountdown`, `createInitialState`, `cloneState`, `nullInput`, protocol types, constants).
- Produces:
  - `interface PlayerConn { send(msg: ServerMsg): void }`
  - `class Room`: `constructor(code: string)`, `state: GameState`, `addPlayer(conn): { playerId, token } | null`, `removePlayer(id)`, `handleMessage(id, msg: ClientMsg)`, `tick()` (one deterministic step — the unit under test), `start()`/`stop()` (real-time fixed-timestep wrapper), `emptySince: number | null`, `hasHumans(): boolean`, `broadcast(msg)`.
  - Input policy: per-player FIFO queue; new inputs accepted only with `seq > lastReceivedSeq`; queue capped at 4 (oldest dropped); empty queue reuses the last consumed command (held keys keep working); `lastProcessedSeq` reported in every snapshot.
  - Task 9 adds `vsBot`; Task 16 adds pause/forfeit/rejoin.

- [ ] **Step 1: Create the package**

`packages/server/package.json`:
```json
{
  "name": "@blast/server",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "start": "tsx src/index.ts",
    "typecheck": "tsc"
  },
  "dependencies": {
    "@blast/shared": "workspace:*",
    "ws": "^8.18.0"
  },
  "devDependencies": {
    "@types/ws": "^8.5.12"
  }
}
```

`packages/server/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "types": ["node"] },
  "include": ["src"]
}
```

Run: `pnpm install`

- [ ] **Step 2: Write the failing test**

`packages/server/src/room.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { Room, type PlayerConn } from './room';
import {
  COUNTDOWN_TICKS, SNAPSHOT_EVERY, SPAWN_POINTS, nullInput,
  type InputCommand, type ServerMsg,
} from '@blast/shared';

class FakeConn implements PlayerConn {
  msgs: ServerMsg[] = [];
  send(msg: ServerMsg): void { this.msgs.push(msg); }
  snapshots() { return this.msgs.filter((m) => m.t === 'snapshot'); }
  last() { return this.msgs[this.msgs.length - 1]; }
}

function cmd(seq: number, partial: Partial<InputCommand> = {}): InputCommand {
  return { ...nullInput(), seq, tick: seq, ...partial,
    buttons: { ...nullInput().buttons, ...(partial.buttons ?? {}) } };
}

function fullRoom() {
  const room = new Room('TEST-ROOM');
  const c0 = new FakeConn();
  const c1 = new FakeConn();
  const p0 = room.addPlayer(c0)!;
  const p1 = room.addPlayer(c1)!;
  return { room, c0, c1, p0, p1 };
}

describe('Room joining', () => {
  it('assigns slots 0 and 1, then rejects a third', () => {
    const room = new Room('TEST-ROOM');
    const a = room.addPlayer(new FakeConn());
    const b = room.addPlayer(new FakeConn());
    expect(a?.playerId).toBe(0);
    expect(b?.playerId).toBe(1);
    expect(a?.token).not.toBe(b?.token);
    expect(room.addPlayer(new FakeConn())).toBeNull();
  });

  it('starts the countdown when the second player joins and notifies the first', () => {
    const { room, c0 } = fullRoom();
    expect(room.state.phase).toBe('countdown');
    expect(c0.msgs.some((m) => m.t === 'opponent_joined')).toBe(true);
  });
});

describe('Room ticking', () => {
  it('broadcasts a snapshot every SNAPSHOT_EVERY ticks with lastProcessedSeq', () => {
    const { room, c0, c1 } = fullRoom();
    room.handleMessage(0, { t: 'input', inputs: [cmd(1)] });
    for (let i = 0; i < SNAPSHOT_EVERY * 3; i++) room.tick();
    expect(c0.snapshots()).toHaveLength(3);
    expect(c1.snapshots()).toHaveLength(3);
    const snap = c0.snapshots()[0];
    if (snap.t !== 'snapshot') return;
    expect(snap.lastProcessedSeq[0]).toBe(1);
    expect(snap.serverTick).toBe(snap.state.tick);
  });

  it('consumes one input per tick and reuses the last on starvation', () => {
    const { room } = fullRoom();
    for (let i = 0; i < COUNTDOWN_TICKS; i++) room.tick(); // reach playing
    room.handleMessage(0, { t: 'input', inputs: [cmd(1, { buttons: { right: true } as never })] });
    for (let i = 0; i < 30; i++) room.tick(); // only 1 queued input for 30 ticks
    expect(room.state.players[0].pos.x).toBeGreaterThan(SPAWN_POINTS[0].x + 100);
  });

  it('ignores stale and duplicate seq numbers', () => {
    const { room } = fullRoom();
    room.handleMessage(0, { t: 'input', inputs: [cmd(5)] });
    room.handleMessage(0, { t: 'input', inputs: [cmd(4), cmd(5), cmd(6)] });
    for (let i = 0; i < 4; i++) room.tick();
    // seq 4 and duplicate 5 must have been dropped: only 5 then 6 consumed.
    expect(room.lastProcessedSeqFor(0)).toBe(6);
  });

  it('caps the queue at 4 by dropping oldest', () => {
    const { room } = fullRoom();
    for (let i = 0; i < COUNTDOWN_TICKS; i++) room.tick();
    room.handleMessage(0, { t: 'input', inputs: Array.from({ length: 5 }, (_, i) => cmd(i + 1)) });
    room.handleMessage(0, { t: 'input', inputs: [cmd(6), cmd(7)] });
    room.tick();
    // 7 queued, capped to 4 → oldest (1,2,3) dropped, tick consumed 4.
    expect(room.lastProcessedSeqFor(0)).toBe(4);
  });

  it('emits round_over and match_over events on phase transitions', () => {
    const { room, c1 } = fullRoom();
    for (let i = 0; i < COUNTDOWN_TICKS; i++) room.tick();
    room.state.players[1].hp = 1;
    room.state.roundWins = [4, 0];
    room.state.players[0].pos = { x: room.state.players[1].pos.x - 100, y: room.state.players[1].pos.y };
    room.handleMessage(0, { t: 'input', inputs: [cmd(1, { fire: true, aimAngle: 0 })] });
    for (let i = 0; i < 10; i++) room.tick();
    expect(c1.msgs.some((m) => m.t === 'match_over' && m.winner === 0)).toBe(true);
  });
});

describe('Room lifecycle', () => {
  it('tracks emptiness for reaping', () => {
    const room = new Room('TEST-ROOM');
    expect(room.emptySince).not.toBeNull();
    const c = new FakeConn();
    room.addPlayer(c);
    expect(room.emptySince).toBeNull();
    room.removePlayer(0);
    expect(room.emptySince).not.toBeNull();
  });

  it('notifies the opponent on leave', () => {
    const { room, c1 } = fullRoom();
    room.removePlayer(0);
    expect(c1.msgs.some((m) => m.t === 'opponent_left')).toBe(true);
  });

  it('a new player filling a vacated slot gets a fresh session', () => {
    const { room, p0 } = fullRoom();
    room.handleMessage(0, { t: 'input', inputs: [cmd(50)] });
    room.tick();
    room.removePlayer(0);
    const replacement = room.addPlayer(new FakeConn());
    expect(replacement?.playerId).toBe(0);
    expect(replacement?.token).not.toBe(p0.token);
    // The newcomer's low seq numbers must not be rejected as stale.
    room.handleMessage(0, { t: 'input', inputs: [cmd(1)] });
    room.tick();
    expect(room.lastProcessedSeqFor(0)).toBe(1);
  });

  it('rematch from match_over resets and restarts once both agree', () => {
    const { room } = fullRoom();
    room.state.phase = 'match_over';
    room.state.winner = 0;
    room.state.roundWins = [5, 2];
    room.handleMessage(0, { t: 'rematch' });
    expect(room.state.phase).toBe('match_over'); // one vote is not enough
    room.handleMessage(1, { t: 'rematch' });
    expect(room.state.phase).toBe('countdown');
    expect(room.state.roundWins).toEqual([0, 0]);
    expect(room.state.winner).toBeNull();
  });

  it('real-time loop advances ticks', async () => {
    const { room } = fullRoom();
    room.start();
    await new Promise((r) => setTimeout(r, 200));
    room.stop();
    expect(room.state.tick).toBeGreaterThanOrEqual(3);
    expect(room.state.tick).toBeLessThan(20);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm vitest run packages/server/src/room.test.ts`
Expected: FAIL — cannot resolve `./room`.

- [ ] **Step 4: Implement**

`packages/server/src/room.ts`:
```ts
import { randomUUID } from 'node:crypto';
import {
  INPUT_QUEUE_CAP, MAX_CATCHUP_TICKS, SNAPSHOT_EVERY, TICK_MS,
  beginCountdown, cloneState, createInitialState, nullInput, step,
  type ClientMsg, type GameState, type InputCommand, type PlayerId,
  type ServerMsg, type TickInputs,
} from '@blast/shared';

export interface PlayerConn {
  send(msg: ServerMsg): void;
}

export class Room {
  readonly code: string;
  state: GameState = createInitialState();
  emptySince: number | null = Date.now();

  protected conns: [PlayerConn | null, PlayerConn | null] = [null, null];
  protected isBot: [boolean, boolean] = [false, false];
  private tokens: [string, string] = [randomUUID(), randomUUID()];
  private queues: [InputCommand[], InputCommand[]] = [[], []];
  private lastReceivedSeq: [number, number] = [0, 0];
  private lastProcessedSeq: [number, number] = [0, 0];
  private lastConsumed: [InputCommand, InputCommand] = [nullInput(), nullInput()];
  private rematchVotes: [boolean, boolean] = [false, false];
  private timer: ReturnType<typeof setInterval> | null = null;
  private acc = 0;
  private lastTime = 0;

  constructor(code: string) {
    this.code = code;
  }

  addPlayer(conn: PlayerConn): { playerId: PlayerId; token: string } | null {
    const slot: PlayerId | null = this.conns[0] === null ? 0 : this.conns[1] === null ? 1 : null;
    if (slot === null) return null;
    this.conns[slot] = conn;
    this.isBot[slot] = false;
    // A vacated slot may hold a departed player's session: mint a fresh
    // token and reset seq/queue state so the newcomer's inputs are accepted.
    this.tokens[slot] = randomUUID();
    this.queues[slot] = [];
    this.lastReceivedSeq[slot] = 0;
    this.lastProcessedSeq[slot] = 0;
    this.lastConsumed[slot] = nullInput();
    this.emptySince = null;
    const other = this.conns[slot === 0 ? 1 : 0];
    if (other) other.send({ t: 'opponent_joined' });
    this.maybeStart();
    return { playerId: slot, token: this.tokens[slot] };
  }

  removePlayer(id: PlayerId): void {
    if (this.conns[id] === null) return;
    this.conns[id] = null;
    const other = this.conns[id === 0 ? 1 : 0];
    if (other) other.send({ t: 'opponent_left' });
    if (!this.hasHumans()) this.emptySince = Date.now();
  }

  hasHumans(): boolean {
    return this.conns.some((c, i) => c !== null && !this.isBot[i]);
  }

  handleMessage(id: PlayerId, msg: ClientMsg): void {
    if (msg.t === 'input') {
      const q = this.queues[id];
      for (const cmd of msg.inputs) {
        if (cmd.seq > this.lastReceivedSeq[id]) {
          q.push(cmd);
          this.lastReceivedSeq[id] = cmd.seq;
        }
      }
    } else if (msg.t === 'rematch') {
      if (this.state.phase !== 'match_over') return;
      this.rematchVotes[id] = true;
      const otherId = id === 0 ? 1 : 0;
      if (this.rematchVotes[otherId] || this.isBot[otherId]) {
        this.state = createInitialState();
        beginCountdown(this.state);
        this.rematchVotes = [false, false];
        this.queues = [[], []];
        this.lastConsumed = [nullInput(), nullInput()];
      }
    }
  }

  /** One deterministic simulation step. The real-time loop and tests both call this. */
  tick(): void {
    const inputs: TickInputs = [null, null];
    for (const id of [0, 1] as const) {
      const q = this.queues[id];
      while (q.length > INPUT_QUEUE_CAP) q.shift();
      const cmd = q.shift() ?? this.lastConsumed[id];
      this.lastConsumed[id] = cmd;
      if (cmd.seq > this.lastProcessedSeq[id]) this.lastProcessedSeq[id] = cmd.seq;
      inputs[id] = cmd;
    }
    const prevPhase = this.state.phase;
    this.state = step(this.state, inputs);
    if (this.state.phase !== prevPhase) {
      if (this.state.phase === 'round_over') {
        this.broadcast({ t: 'round_over', roundWins: this.state.roundWins });
      } else if (this.state.phase === 'match_over' && this.state.winner !== null) {
        this.broadcast({ t: 'match_over', winner: this.state.winner });
      }
    }
    if (this.state.tick % SNAPSHOT_EVERY === 0) {
      this.broadcast({
        t: 'snapshot',
        serverTick: this.state.tick,
        lastProcessedSeq: [this.lastProcessedSeq[0], this.lastProcessedSeq[1]],
        state: cloneState(this.state),
      });
    }
  }

  start(): void {
    if (this.timer) return;
    this.lastTime = performance.now();
    this.acc = 0;
    this.timer = setInterval(() => this.pump(), TICK_MS / 2);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  broadcast(msg: ServerMsg): void {
    for (const c of this.conns) c?.send(msg);
  }

  lastProcessedSeqFor(id: PlayerId): number {
    return this.lastProcessedSeq[id];
  }

  protected maybeStart(): void {
    if (this.conns[0] && this.conns[1] && this.state.phase === 'waiting') {
      beginCountdown(this.state);
    }
  }

  private pump(): void {
    const now = performance.now();
    this.acc += now - this.lastTime;
    this.lastTime = now;
    let ticks = 0;
    while (this.acc >= TICK_MS && ticks < MAX_CATCHUP_TICKS) {
      this.tick();
      this.acc -= TICK_MS;
      ticks += 1;
    }
    if (this.acc >= TICK_MS) this.acc = 0; // overran the cap: drop lost time, no death spiral
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm vitest run packages/server/src/room.test.ts`
Expected: all pass (10 tests).

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(server): authoritative Room with fixed-timestep tick, input queues, snapshots"
```

---

### Task 8: Server — Lobby with room codes

**Files:**
- Create: `packages/server/src/lobby.ts`
- Test: `packages/server/src/lobby.test.ts`

**Interfaces:**
- Consumes: `Room` (Task 7).
- Produces: `class Lobby`: `createRoom(): Room` (unique word-pair code, room already `start()`ed), `get(code: string): Room | undefined`, `reap(now?: number): void` (stops and deletes rooms empty > 5 min), `size: number`. Task 9 extends `createRoom(vsBot)`.

- [ ] **Step 1: Write the failing test**

`packages/server/src/lobby.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'vitest';
import { Lobby } from './lobby';

describe('Lobby', () => {
  const lobby = new Lobby();
  afterEach(() => {
    for (let i = lobby.size; i > 0; i--) lobby.reap(Number.MAX_SAFE_INTEGER);
  });

  it('creates rooms with WORD-WORD codes and no duplicates', () => {
    const codes = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const room = lobby.createRoom();
      expect(room.code).toMatch(/^[A-Z]+-[A-Z]+(-[A-Z0-9]+)?$/);
      expect(codes.has(room.code)).toBe(false);
      codes.add(room.code);
      room.stop();
    }
    expect(lobby.get(Array.from(codes)[0])).toBeDefined();
    expect(lobby.get('NOPE-NOPE')).toBeUndefined();
  });

  it('reaps rooms that have been empty for over 5 minutes', () => {
    const room = lobby.createRoom();
    room.stop();
    const later = Date.now() + 6 * 60_000;
    lobby.reap(later);
    expect(lobby.get(room.code)).toBeUndefined();
  });

  it('does not reap occupied or recently-emptied rooms', () => {
    const recent = lobby.createRoom();
    recent.stop();
    const occupied = lobby.createRoom();
    occupied.stop();
    occupied.addPlayer({ send() {} });
    lobby.reap(Date.now() + 60_000);
    expect(lobby.get(recent.code)).toBeDefined();
    expect(lobby.get(occupied.code)).toBeDefined();
    // No matter how much time passes, an occupied room is never reaped.
    lobby.reap(Number.MAX_SAFE_INTEGER);
    expect(lobby.get(occupied.code)).toBeDefined();
    occupied.removePlayer(0); // let afterEach reap it
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/server/src/lobby.test.ts`
Expected: FAIL — cannot resolve `./lobby`.

- [ ] **Step 3: Implement**

`packages/server/src/lobby.ts`:
```ts
import { Room } from './room';

const WORDS = [
  'TIGER', 'EAGLE', 'MANGO', 'DELTA', 'RIVER', 'STORM', 'NOVA', 'PIXEL',
  'LUNAR', 'CORAL', 'EMBER', 'FROST', 'ORBIT', 'QUARK', 'SPARK', 'ZEBRA',
];

const REAP_AFTER_MS = 5 * 60_000;

function pick(): string {
  return WORDS[Math.floor(Math.random() * WORDS.length)];
}

export class Lobby {
  private rooms = new Map<string, Room>();

  get size(): number {
    return this.rooms.size;
  }

  createRoom(): Room {
    let code = `${pick()}-${pick()}`;
    for (let attempt = 0; this.rooms.has(code); attempt++) {
      code = attempt < 20
        ? `${pick()}-${pick()}`
        : `${pick()}-${pick()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    }
    const room = new Room(code);
    this.rooms.set(code, room);
    room.start();
    return room;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  reap(now: number = Date.now()): void {
    for (const [code, room] of this.rooms) {
      if (room.emptySince !== null && now - room.emptySince > REAP_AFTER_MS) {
        room.stop();
        this.rooms.delete(code);
      }
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run packages/server/src/lobby.test.ts`
Expected: 3 passed.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(server): lobby with word-pair room codes and reaping"
```

---

### Task 9: Server — rule-based bot

**Files:**
- Create: `packages/server/src/bot.ts`
- Modify: `packages/server/src/room.ts` (vsBot option), `packages/server/src/lobby.ts` (pass-through)
- Test: `packages/server/src/bot.test.ts`

**Interfaces:**
- Consumes: `PlayerConn`, `Room.handleMessage`, `hasLineOfSight`, state/input types.
- Produces:
  - `mulberry32(seed: number): () => number` — seeded PRNG.
  - `class Bot implements PlayerConn`: `constructor(room: Room, id: PlayerId, seed?: number)`; on every `snapshot` it receives, computes an `InputCommand` via `think(state)` (exposed for tests) and feeds it back through `room.handleMessage(id, { t: 'input', inputs: [cmd] })` — the same pipeline as a human.
  - `Room` gains `constructor(code, opts?: { vsBot?: boolean })`: when `vsBot`, slot 1 is a `Bot` (`isBot[1] = true`), so one human + bot starts the match, `hasHumans()` ignores the bot, and rematch needs only the human's vote (already handled in Task 7's rematch logic via `isBot`).
  - `Lobby.createRoom(vsBot?: boolean)` passes the option through.

- [ ] **Step 1: Write the failing test**

`packages/server/src/bot.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { Bot, mulberry32 } from './bot';
import { Room, type PlayerConn } from './room';
import { COUNTDOWN_TICKS, createInitialState, type ServerMsg } from '@blast/shared';

class FakeConn implements PlayerConn {
  msgs: ServerMsg[] = [];
  send(msg: ServerMsg): void { this.msgs.push(msg); }
}

describe('mulberry32', () => {
  it('is deterministic per seed', () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

describe('Bot.think', () => {
  it('aims roughly at the opponent and fires with line of sight', () => {
    const room = new Room('BOT-TEST', { vsBot: true });
    const bot = new Bot(room, 1, 7);
    const state = createInitialState();
    state.phase = 'playing';
    // The spawn lane (y=450) is wall-blocked by design; use the open top lane.
    state.players[0].pos = { x: 200, y: 80 };
    state.players[1].pos = { x: 1400, y: 80 };
    // Bot is player 1, foe is to its left: aim ≈ ±PI.
    let fired = false;
    for (let i = 0; i < 20; i++) {
      const cmd = bot.think(state);
      expect(Math.abs(Math.abs(cmd.aimAngle) - Math.PI)).toBeLessThan(0.5);
      if (cmd.fire) fired = true;
    }
    expect(fired).toBe(true);
    room.stop();
  });

  it('issues strictly increasing seq numbers', () => {
    const room = new Room('BOT-TEST', { vsBot: true });
    const bot = new Bot(room, 1, 7);
    const state = createInitialState();
    state.phase = 'playing';
    const s1 = bot.think(state).seq;
    const s2 = bot.think(state).seq;
    expect(s2).toBeGreaterThan(s1);
    room.stop();
  });
});

describe('vsBot room', () => {
  it('starts when the single human joins and the bot actually plays', () => {
    const room = new Room('BOT-TEST', { vsBot: true });
    const human = new FakeConn();
    const joined = room.addPlayer(human);
    expect(joined?.playerId).toBe(0);
    expect(room.state.phase).toBe('countdown');
    expect(room.hasHumans()).toBe(true);
    for (let i = 0; i < COUNTDOWN_TICKS + 300; i++) room.tick();
    const p1 = room.state.players[1];
    const botActed =
      p1.pos.x !== 1400 || p1.pos.y !== 450 ||
      room.state.projectiles.length > 0 ||
      room.state.players[0].hp < 3 ||
      room.state.phase !== 'playing';
    expect(botActed).toBe(true);
    room.stop();
  });

  it('bot leaving-alone reaps correctly: room is empty when the human leaves', () => {
    const room = new Room('BOT-TEST', { vsBot: true });
    room.addPlayer(new FakeConn());
    expect(room.emptySince).toBeNull();
    room.removePlayer(0);
    expect(room.emptySince).not.toBeNull();
    room.stop();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/server/src/bot.test.ts`
Expected: FAIL — cannot resolve `./bot`; `Room` constructor takes no options yet.

- [ ] **Step 3: Implement**

`packages/server/src/bot.ts`:
```ts
import {
  hasLineOfSight, type GameState, type InputCommand, type PlayerId, type ServerMsg,
} from '@blast/shared';
import type { PlayerConn, Room } from './room';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEEK_DIST = 450;
const FLEE_DIST = 250;
const AIM_NOISE = 0.25;

export class Bot implements PlayerConn {
  private seq = 0;
  private strafeDir = 1;
  private rand: () => number;

  constructor(private room: Room, private id: PlayerId, seed = 42) {
    this.rand = mulberry32(seed);
  }

  send(msg: ServerMsg): void {
    if (msg.t !== 'snapshot') return;
    if (msg.state.phase !== 'playing') return;
    const cmd = this.think(msg.state);
    this.room.handleMessage(this.id, { t: 'input', inputs: [cmd] });
  }

  think(state: GameState): InputCommand {
    const me = state.players[this.id];
    const foe = state.players[this.id === 0 ? 1 : 0];
    const dx = foe.pos.x - me.pos.x;
    const dy = foe.pos.y - me.pos.y;
    const dist = Math.max(1, Math.hypot(dx, dy));
    const nx = dx / dist;
    const ny = dy / dist;

    const rawAim = Math.atan2(dy, dx) + (this.rand() - 0.5) * AIM_NOISE;
    if (this.rand() < 0.03) this.strafeDir *= -1;

    let mx = -ny * this.strafeDir;
    let my = nx * this.strafeDir;
    if (dist > SEEK_DIST) { mx += nx; my += ny; }
    else if (dist < FLEE_DIST) { mx -= nx; my -= ny; }

    const los = hasLineOfSight(me.pos, foe.pos);
    this.seq += 1;
    return {
      seq: this.seq,
      tick: state.tick,
      buttons: { up: my < -0.3, down: my > 0.3, left: mx < -0.3, right: mx > 0.3 },
      aimAngle: Math.atan2(Math.sin(rawAim), Math.cos(rawAim)),
      fire: los && foe.alive && this.rand() < 0.5,
    };
  }
}
```

In `packages/server/src/room.ts`, replace the constructor with:
```ts
  constructor(code: string, opts: { vsBot?: boolean } = {}) {
    this.code = code;
    if (opts.vsBot) {
      // Deferred import shape: Bot imports Room's types only, so this is cycle-safe.
      // Random per-room seed: otherwise every bot match plays out identically.
      this.conns[1] = new Bot(this, 1, (Math.random() * 2 ** 32) >>> 0);
      this.isBot[1] = true;
    }
  }
```
and add the import at the top of `room.ts`:
```ts
import { Bot } from './bot';
```
`maybeStart()` already fires when both slots are non-null, so a vsBot room starts as soon as the human joins. `removePlayer` on the human already flips `emptySince` because `hasHumans()` ignores bots.

In `packages/server/src/lobby.ts`, change `createRoom`:
```ts
  createRoom(vsBot = false): Room {
    let code = `${pick()}-${pick()}`;
    for (let attempt = 0; this.rooms.has(code); attempt++) {
      code = attempt < 20
        ? `${pick()}-${pick()}`
        : `${pick()}-${pick()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    }
    const room = new Room(code, { vsBot });
    this.rooms.set(code, room);
    room.start();
    return room;
  }
```

- [ ] **Step 4: Run all server tests**

Run: `pnpm vitest run packages/server`
Expected: room, lobby, and bot suites all pass.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(server): rule-based bot playing through the input pipeline"
```

---

### Task 10: Server — WebSocket app, heartbeat, static serving

**Files:**
- Create: `packages/server/src/app.ts`, `packages/server/src/index.ts`
- Test: `packages/server/src/app.test.ts`

**Interfaces:**
- Consumes: `Lobby`, `Room`, `parseClientMsg`, `ServerMsg` types.
- Produces: `createApp(): { server: http.Server; lobby: Lobby; shutdown(): void }` — HTTP server with WS upgrade attached, NOT listening (callers/tests call `server.listen`). Message routing: `create_room`/`join_room` establish a session; `input`/`rematch` forward to the session's room; malformed messages close the socket with code 4000. Heartbeat: ping every 5 s, terminate after 15 s without pong. Static: serves `packages/client/dist` with `index.html` fallback. `index.ts` is the entrypoint: `createApp()` + listen on `process.env.PORT ?? 8080`. Task 16 adds `rejoin` routing.

- [ ] **Step 1: Write the failing test**

`packages/server/src/app.test.ts`:
```ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { connect as netConnect, type AddressInfo } from 'node:net';
import { createApp } from './app';
import type { ServerMsg } from '@blast/shared';

let app: ReturnType<typeof createApp>;
let port: number;

beforeAll(async () => {
  app = createApp();
  await new Promise<void>((resolve) => app.server.listen(0, resolve));
  port = (app.server.address() as AddressInfo).port;
});

afterAll(() => {
  app.shutdown();
});

function connect(): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

function nextMsg(ws: WebSocket, pred: (m: ServerMsg) => boolean, timeoutMs = 3000): Promise<ServerMsg> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out waiting for message')), timeoutMs);
    const onMsg = (data: WebSocket.RawData) => {
      const msg = JSON.parse(String(data)) as ServerMsg;
      if (pred(msg)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(msg);
      }
    };
    ws.on('message', onMsg);
  });
}

describe('app', () => {
  it('creates a room over websocket and starts receiving snapshots', async () => {
    const ws = await connect();
    ws.send(JSON.stringify({ t: 'create_room', vsBot: false }));
    const created = await nextMsg(ws, (m) => m.t === 'room_created');
    expect(created.t).toBe('room_created');
    if (created.t !== 'room_created') return;
    expect(created.playerId).toBe(0);
    expect(created.token.length).toBeGreaterThan(10);
    const snap = await nextMsg(ws, (m) => m.t === 'snapshot');
    expect(snap.t).toBe('snapshot');
    ws.close();
  });

  it('joins by code (case-insensitive) and notifies the creator', async () => {
    const a = await connect();
    a.send(JSON.stringify({ t: 'create_room', vsBot: false }));
    const created = await nextMsg(a, (m) => m.t === 'room_created');
    if (created.t !== 'room_created') return;
    // Arm the creator's waiter BEFORE the join: the server sends
    // opponent_joined to A before joined reaches B, and ws drops
    // messages that arrive with no listener attached.
    const opponentJoined = nextMsg(a, (m) => m.t === 'opponent_joined');
    const b = await connect();
    b.send(JSON.stringify({ t: 'join_room', code: created.code.toLowerCase() }));
    const joined = await nextMsg(b, (m) => m.t === 'joined');
    if (joined.t !== 'joined') return;
    expect(joined.playerId).toBe(1);
    await opponentJoined;
    a.close();
    b.close();
  });

  it('rejects a bad room code with an error message', async () => {
    const ws = await connect();
    ws.send(JSON.stringify({ t: 'join_room', code: 'NO-SUCH-ROOM' }));
    const err = await nextMsg(ws, (m) => m.t === 'error');
    expect(err.t).toBe('error');
    ws.close();
  });

  it('closes the socket on malformed messages', async () => {
    const ws = await connect();
    const closed = new Promise<number>((resolve) => ws.on('close', (code) => resolve(code)));
    ws.send('garbage{{{');
    expect(await closed).toBe(4000);
  });

  it('rejects sibling-dir path-traversal request targets with 403', async () => {
    // Absolute-form targets keep leading ".." through normalize(), so
    // "dist/../dist-evil" escapes a bare startsWith(CLIENT_DIST) check.
    const response = await new Promise<string>((resolve, reject) => {
      const sock = netConnect(port, '127.0.0.1', () => {
        sock.write('GET http://evil/../../../dist-evil/secret.txt HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
      });
      let buf = '';
      sock.on('data', (d) => { buf += String(d); });
      sock.on('end', () => resolve(buf));
      sock.on('error', reject);
    });
    expect(response.startsWith('HTTP/1.1 403')).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/server/src/app.test.ts`
Expected: FAIL — cannot resolve `./app`.

- [ ] **Step 3: Implement**

`packages/server/src/app.ts`:
```ts
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { parseClientMsg, type PlayerId, type ServerMsg } from '@blast/shared';
import { Lobby } from './lobby';
import type { Room } from './room';

const CLIENT_DIST = fileURLToPath(new URL('../../client/dist', import.meta.url));
const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};
const HEARTBEAT_INTERVAL_MS = 5_000;
const HEARTBEAT_TIMEOUT_MS = 15_000;
const REAP_INTERVAL_MS = 60_000;

interface Session { room: Room; playerId: PlayerId; }

export function createApp(): { server: Server; lobby: Lobby; shutdown(): void } {
  const lobby = new Lobby();
  const server = createServer(handleHttp);
  const wss = new WebSocketServer({ server });
  const lastPong = new Map<WebSocket, number>();

  wss.on('connection', (ws) => {
    let session: Session | null = null;
    lastPong.set(ws, Date.now());
    ws.on('pong', () => lastPong.set(ws, Date.now()));

    const send = (msg: ServerMsg) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    };
    const conn = { send };

    ws.on('message', (data) => {
      const msg = parseClientMsg(String(data));
      if (!msg) {
        ws.close(4000, 'bad message');
        return;
      }
      switch (msg.t) {
        case 'create_room': {
          if (session) return;
          const room = lobby.createRoom(msg.vsBot);
          const joined = room.addPlayer(conn);
          if (!joined) return;
          session = { room, playerId: joined.playerId };
          send({ t: 'room_created', code: room.code, playerId: joined.playerId, token: joined.token });
          break;
        }
        case 'join_room': {
          if (session) return;
          const room = lobby.get(msg.code);
          const joined = room?.addPlayer(conn);
          if (!room || !joined) {
            send({ t: 'error', message: 'Room not found or full' });
            return;
          }
          session = { room, playerId: joined.playerId };
          send({ t: 'joined', code: room.code, playerId: joined.playerId, token: joined.token });
          break;
        }
        case 'rejoin':
          send({ t: 'error', message: 'Rejoin not supported yet' });
          break;
        default:
          session?.room.handleMessage(session.playerId, msg);
      }
    });

    ws.on('close', () => {
      lastPong.delete(ws);
      if (session) session.room.removePlayer(session.playerId);
    });
  });

  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const ws of wss.clients) {
      if (now - (lastPong.get(ws) ?? now) > HEARTBEAT_TIMEOUT_MS) ws.terminate();
      else ws.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);

  const reaper = setInterval(() => lobby.reap(), REAP_INTERVAL_MS);

  return {
    server,
    lobby,
    shutdown() {
      clearInterval(heartbeat);
      clearInterval(reaper);
      lobby.reap(Number.MAX_SAFE_INTEGER);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      server.close();
    },
  };
}

async function handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = (req.url ?? '/').split('?')[0];
  const rel = normalize(url === '/' ? '/index.html' : url);
  const path = join(CLIENT_DIST, rel);
  // Segment-aware boundary check: a bare startsWith(CLIENT_DIST) would let
  // non-origin-form request targets escape into sibling dirs (dist-evil/).
  if (path !== CLIENT_DIST && !path.startsWith(CLIENT_DIST + sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const data = await readFile(path);
    res.writeHead(200, { 'content-type': MIME[extname(path)] ?? 'application/octet-stream' }).end(data);
  } catch {
    try {
      const index = await readFile(join(CLIENT_DIST, 'index.html'));
      res.writeHead(200, { 'content-type': 'text/html' }).end(index);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' })
        .end('Client not built. Run: pnpm build');
    }
  }
}
```

`packages/server/src/index.ts`:
```ts
import { createApp } from './app';

const PORT = Number(process.env.PORT ?? 8080);
const { server } = createApp();
server.listen(PORT, () => {
  console.log(`Blast Radius server on http://localhost:${PORT}`);
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run packages/server/src/app.test.ts`
Expected: 4 passed. Also `pnpm --filter @blast/server typecheck` — clean.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(server): websocket app with sessions, heartbeat, static serving"
```

---
### Task 11: Client — scaffold, NetClient, lag shim

**Files:**
- Create: `packages/client/package.json`, `packages/client/tsconfig.json`, `packages/client/vite.config.ts`, `packages/client/.env.development`, `packages/client/index.html`, `packages/client/src/style.css`, `packages/client/src/main.ts` (placeholder boot log; replaced in Task 15), `packages/client/src/net.ts`
- Test: `packages/client/src/net.test.ts`

**Interfaces:**
- Consumes: `ClientMsg`, `ServerMsg` from `@blast/shared`.
- Produces:
  - `interface LagSettings { delayMs: number; jitterMs: number; loss: number }` (delayMs is ONE-WAY; loss is 0..1).
  - `class LagShim`: `settings: LagSettings`; `wrap<T>(deliver: (item: T) => void): (item: T) => void` — returns a function that delays/jitters/drops but never reorders (TCP semantics).
  - `class NetClient`: `sendLag: LagShim`, `recvLag: LagShim`, `onMessage: (msg: ServerMsg) => void`, `onOpen: () => void`, `onClose: () => void`, `connect(url: string): void`, `send(msg: ClientMsg): void`, `close(): void`.
  - The HTML contains ALL four screens (`#menu`, `#lobby`, `#game`, `#rematch`) — later tasks only write TS, never HTML.

- [ ] **Step 1: Create the package**

`packages/client/package.json`:
```json
{
  "name": "@blast/client",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "typecheck": "tsc"
  },
  "dependencies": {
    "@blast/shared": "workspace:*"
  },
  "devDependencies": {
    "vite": "^5.4.0"
  }
}
```

`packages/client/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "lib": ["ES2022", "DOM", "DOM.Iterable"], "types": ["vite/client"] },
  "include": ["src"]
}
```

`packages/client/vite.config.ts`:
```ts
import { defineConfig } from 'vite';

export default defineConfig({});
```

`packages/client/.env.development`:
```
VITE_WS_URL=ws://localhost:8080
```

`packages/client/index.html`:
```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no">
  <title>Blast Radius</title>
  <link rel="stylesheet" href="/src/style.css">
</head>
<body>
  <div id="menu" class="screen">
    <h1>BLAST RADIUS</h1>
    <button id="btn-create">Create Room</button>
    <button id="btn-practice">Practice vs Bot</button>
    <div class="join-row">
      <input id="join-code" placeholder="TIGER-MANGO" autocapitalize="characters" autocomplete="off">
      <button id="btn-join">Join</button>
    </div>
    <p id="menu-error" class="error"></p>
  </div>
  <div id="lobby" class="screen hidden">
    <h2>Room code</h2>
    <div id="room-code" class="code"></div>
    <p>Share this code with your opponent. The match starts when they join.</p>
  </div>
  <div id="game" class="screen hidden">
    <canvas id="canvas"></canvas>
    <div id="banner" class="hidden"></div>
  </div>
  <div id="rematch" class="screen hidden">
    <h2 id="result"></h2>
    <button id="btn-rematch">Rematch</button>
    <button id="btn-menu">Back to Menu</button>
  </div>
  <script type="module" src="/src/main.ts"></script>
</body>
</html>
```

`packages/client/src/style.css`:
```css
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { height: 100%; background: #0a0d10; color: #e8edf2; font-family: system-ui, sans-serif; overflow: hidden; }
.screen { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; }
.hidden { display: none !important; }
h1 { letter-spacing: 0.3em; font-size: 2.2rem; color: #4fc3f7; }
button { font-size: 1.1rem; padding: 12px 28px; border: 1px solid #4fc3f7; background: transparent; color: #e8edf2; border-radius: 6px; cursor: pointer; }
button:hover { background: #4fc3f722; }
.join-row { display: flex; gap: 8px; }
input { font-size: 1.1rem; padding: 12px; background: #131920; border: 1px solid #2e3a45; color: #e8edf2; border-radius: 6px; text-transform: uppercase; width: 220px; }
.code { font-size: 2.4rem; font-weight: 700; letter-spacing: 0.15em; color: #ffd54f; }
.error { color: #ff8a65; min-height: 1.2em; }
#game { position: relative; justify-content: center; }
canvas { max-width: 100vw; max-height: 100vh; aspect-ratio: 16 / 9; background: #101418; touch-action: none; }
#banner { position: absolute; top: 12%; left: 50%; transform: translateX(-50%); padding: 10px 24px; background: #000a; border: 1px solid #2e3a45; border-radius: 8px; font-size: 1.1rem; }
```

`packages/client/src/main.ts` (placeholder until Task 15):
```ts
console.log('Blast Radius client boot');
```

Run: `pnpm install`

- [ ] **Step 2: Write the failing test**

`packages/client/src/net.test.ts`:
```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LagShim } from './net';

describe('LagShim', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('passes through synchronously when disabled', () => {
    const shim = new LagShim();
    const got: string[] = [];
    const send = shim.wrap<string>((s) => got.push(s));
    send('a');
    expect(got).toEqual(['a']);
  });

  it('delays delivery by delayMs', () => {
    const shim = new LagShim();
    shim.settings.delayMs = 100;
    const got: string[] = [];
    const send = shim.wrap<string>((s) => got.push(s));
    send('a');
    expect(got).toEqual([]);
    vi.advanceTimersByTime(99);
    expect(got).toEqual([]);
    vi.advanceTimersByTime(2);
    expect(got).toEqual(['a']);
  });

  it('never reorders even with jitter', () => {
    const shim = new LagShim();
    shim.settings.delayMs = 50;
    shim.settings.jitterMs = 100;
    const got: string[] = [];
    const send = shim.wrap<string>((s) => got.push(s));
    for (let i = 0; i < 50; i++) send(String(i));
    vi.advanceTimersByTime(1000);
    expect(got).toEqual(Array.from({ length: 50 }, (_, i) => String(i)));
  });

  it('drops everything at loss=1', () => {
    const shim = new LagShim();
    shim.settings.loss = 1;
    shim.settings.delayMs = 10;
    const got: string[] = [];
    const send = shim.wrap<string>((s) => got.push(s));
    send('a');
    vi.advanceTimersByTime(100);
    expect(got).toEqual([]);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm vitest run packages/client/src/net.test.ts`
Expected: FAIL — cannot resolve `./net`.

- [ ] **Step 4: Implement**

`packages/client/src/net.ts`:
```ts
import type { ClientMsg, ServerMsg } from '@blast/shared';

export interface LagSettings {
  delayMs: number;  // one-way artificial latency
  jitterMs: number; // random extra delay, uniform [0, jitterMs)
  loss: number;     // probability 0..1 a message is dropped
}

/** Artificial-latency shim. Preserves ordering (TCP semantics), can delay and drop. */
export class LagShim {
  settings: LagSettings = { delayMs: 0, jitterMs: 0, loss: 0 };
  private lastDelivery = 0;

  wrap<T>(deliver: (item: T) => void): (item: T) => void {
    return (item: T) => {
      const { delayMs, jitterMs, loss } = this.settings;
      if (delayMs === 0 && jitterMs === 0 && loss === 0) {
        deliver(item);
        return;
      }
      if (Math.random() < loss) return;
      const now = Date.now();
      const target = Math.max(now + delayMs + Math.random() * jitterMs, this.lastDelivery);
      this.lastDelivery = target;
      setTimeout(() => deliver(item), Math.max(0, target - now));
    };
  }
}

export class NetClient {
  sendLag = new LagShim();
  recvLag = new LagShim();
  onMessage: (msg: ServerMsg) => void = () => {};
  onOpen: () => void = () => {};
  onClose: () => void = () => {};

  private ws: WebSocket | null = null;
  private rawSend: (data: string) => void = () => {};

  connect(url: string): void {
    this.close();
    const ws = new WebSocket(url);
    this.ws = ws;
    this.rawSend = this.sendLag.wrap((data: string) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    });
    const deliver = this.recvLag.wrap((data: string) => {
      this.onMessage(JSON.parse(data) as ServerMsg);
    });
    ws.onopen = () => this.onOpen();
    ws.onclose = () => {
      if (this.ws === ws) this.onClose();
    };
    ws.onmessage = (ev) => deliver(String(ev.data));
  }

  send(msg: ClientMsg): void {
    this.rawSend(JSON.stringify(msg));
  }

  close(): void {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm vitest run packages/client/src/net.test.ts`
Expected: 4 passed. Also `pnpm --filter @blast/client typecheck` — clean.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(client): vite scaffold, screens markup, NetClient with lag shim"
```

---

### Task 12: Client — prediction and reconciliation

**Files:**
- Create: `packages/client/src/predict.ts`
- Test: `packages/client/src/predict.test.ts`

**Interfaces:**
- Consumes: `step`, `cloneState`, `GameState`, `InputCommand`, `PlayerId` from `@blast/shared`.
- Produces: `class Predictor`:
  - `constructor(playerId: PlayerId, initial: GameState)`
  - `state: GameState` — the predicted world (only the local player's slice is meaningful for rendering).
  - `pending: InputCommand[]` — inputs sent but not yet acknowledged.
  - `applyLocalInput(cmd: InputCommand): void` — step the shared sim locally with `[cmd, null]`/`[null, cmd]`.
  - `onSnapshot(state: GameState, lastProcessedSeq: [number, number]): void` — drop acked inputs, reset to server state, replay pending; sets `renderOffset` so the rendered position glides instead of snapping.
  - `renderOffset: { x, y }`, `decayOffset(dtSec: number): void`, `renderPos(): Vec2` (= predicted pos + offset), `lastCorrection: number` (px; drives the debug flash).
  - Corrections > 300 px snap instantly (teleports/respawns must not glide).

- [ ] **Step 1: Write the failing test**

`packages/client/src/predict.test.ts`:
```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/client/src/predict.test.ts`
Expected: FAIL — cannot resolve `./predict`.

- [ ] **Step 3: Implement**

`packages/client/src/predict.ts`:
```ts
import {
  cloneState, step,
  type GameState, type InputCommand, type PlayerId, type TickInputs, type Vec2,
} from '@blast/shared';

const CORRECTION_DECAY = 12;  // fraction/s: offset shrinks to ~0 in about 100 ms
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
    // never the accumulated visual error — otherwise a residual offset could pull
    // a genuine teleport under the snap threshold and make a respawn glide.
    this.lastCorrection = Math.hypot(predictedBefore.x - after.x, predictedBefore.y - after.y);
    if (this.lastCorrection >= SNAP_THRESHOLD) {
      // Teleport/respawn: draw exactly at the authoritative spot, no glide.
      this.renderOffset = { x: 0, y: 0 };
      return;
    }
    // Glide: keep the rendered position continuous, then decay toward truth. The
    // deadband applies to the visual gap left to close (which includes any still-
    // decaying offset), not the raw correction — so a tiny fresh correction never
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run packages/client/src/predict.test.ts`
Expected: 4 passed.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(client): prediction with pending-input replay and smoothed reconciliation"
```

---

### Task 13: Client — snapshot interpolation buffer

**Files:**
- Create: `packages/client/src/interp.ts`
- Test: `packages/client/src/interp.test.ts`

**Interfaces:**
- Consumes: `GameState`, `cloneState`.
- Produces: `class InterpolationBuffer`: `constructor(delayMs = 100)`, `push(state: GameState, timeMs: number): void`, `sample(nowMs: number): GameState | null` — returns a clone of the newer bracketing snapshot with player and projectile positions lerped to `nowMs - delayMs`. Projectiles are matched by `id`; a projectile present only in the newer snapshot appears at its newer position. Before the first snapshot returns null; a render time beyond the newest snapshot returns the newest unmodified (no extrapolation).

- [ ] **Step 1: Write the failing test**

`packages/client/src/interp.test.ts`:
```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run packages/client/src/interp.test.ts`
Expected: FAIL — cannot resolve `./interp`.

- [ ] **Step 3: Implement**

`packages/client/src/interp.ts`:
```ts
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run packages/client/src/interp.test.ts`
Expected: 4 passed.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(client): snapshot interpolation buffer for remote entities"
```

---
### Task 14: Client — controls and renderer

**Files:**
- Create: `packages/client/src/controls.ts`, `packages/client/src/render.ts`
- Verify: `pnpm --filter @blast/client typecheck` (DOM-bound code; exercised manually in Task 15)

**Interfaces:**
- Consumes: `Buttons`, `Vec2`, `GameState`, `PlayerId`, arena constants.
- Produces:
  - `interface ControlSample { buttons: Buttons; aimAngle: number; fire: boolean }`
  - `class Controls`: `attach(el: HTMLElement, toWorld: (clientX, clientY) => Vec2): void`, `sample(playerPos: Vec2): ControlSample`. Desktop: WASD/arrows + mouse aim + click/hold fire. Touch (twin-stick): left-half drag = move stick (digital 8-way past 30% deflection), right-half drag = aim stick, fires past 60% deflection.
  - `interface DebugInfo { ping: number; pendingInputs: number; correction: number; snapshotAgeMs: number; lagOn: boolean }`
  - `interface FrameData { localId: PlayerId; localPos: Vec2; localAim: number; localAlive: boolean; interp: GameState | null; predicted: GameState; countdownSec: number | null; banner: string | null; debug: DebugInfo | null }`
  - `class Renderer`: `constructor(canvas)`, `draw(f: FrameData): void`, `screenToWorld(clientX, clientY): Vec2`, `addShake(mag: number): void`. Local player drawn from prediction; remote player + all projectiles + HUD (hp, score, countdown) from the interpolated authoritative state; red border flash whenever `debug.correction > 1`.

- [ ] **Step 1: Implement controls**

`packages/client/src/controls.ts`:
```ts
import type { Buttons, Vec2 } from '@blast/shared';

export interface ControlSample {
  buttons: Buttons;
  aimAngle: number;
  fire: boolean;
}

interface Stick { pointerId: number; start: Vec2; cur: Vec2; }

const STICK_RADIUS = 70;      // px of drag for full deflection
const MOVE_THRESHOLD = 0.3;   // deflection before a direction registers
const FIRE_THRESHOLD = 0.6;   // aim-stick deflection that fires

export class Controls {
  private keys = new Set<string>();
  private mouse: Vec2 = { x: 0, y: 0 };
  private mouseDown = false;
  private usingTouch = false;
  private moveStick: Stick | null = null;
  private aimStick: Stick | null = null;
  private lastAim = 0;
  private toWorld: (x: number, y: number) => Vec2 = (x, y) => ({ x, y });
  private listeners: AbortController | null = null;

  attach(el: HTMLElement, toWorld: (clientX: number, clientY: number) => Vec2): void {
    this.detach();
    this.toWorld = toWorld;
    const ctrl = new AbortController();
    this.listeners = ctrl;
    const opts = { signal: ctrl.signal };
    window.addEventListener('keydown', (e) => this.keys.add(e.code), opts);
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), opts);
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') {
        this.usingTouch = true;
        const stick: Stick = {
          pointerId: e.pointerId,
          start: { x: e.clientX, y: e.clientY },
          cur: { x: e.clientX, y: e.clientY },
        };
        if (e.clientX < window.innerWidth / 2) this.moveStick = stick;
        else this.aimStick = stick;
      } else {
        this.mouseDown = true;
        this.mouse = { x: e.clientX, y: e.clientY };
      }
    }, opts);
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') {
        if (this.moveStick?.pointerId === e.pointerId) this.moveStick.cur = { x: e.clientX, y: e.clientY };
        if (this.aimStick?.pointerId === e.pointerId) this.aimStick.cur = { x: e.clientX, y: e.clientY };
      } else {
        this.mouse = { x: e.clientX, y: e.clientY };
      }
    }, opts);
    const release = (e: PointerEvent) => {
      if (this.moveStick?.pointerId === e.pointerId) this.moveStick = null;
      if (this.aimStick?.pointerId === e.pointerId) this.aimStick = null;
      if (e.pointerType !== 'touch') this.mouseDown = false;
    };
    window.addEventListener('pointerup', release, opts);
    window.addEventListener('pointercancel', release, opts);
    el.addEventListener('contextmenu', (e) => e.preventDefault(), opts);
  }

  /** Remove every listener attach() registered. Safe to call when not attached. */
  detach(): void {
    this.listeners?.abort();
    this.listeners = null;
  }

  sample(playerPos: Vec2): ControlSample {
    if (this.usingTouch) return this.sampleTouch();
    const buttons: Buttons = {
      up: this.keys.has('KeyW') || this.keys.has('ArrowUp'),
      down: this.keys.has('KeyS') || this.keys.has('ArrowDown'),
      left: this.keys.has('KeyA') || this.keys.has('ArrowLeft'),
      right: this.keys.has('KeyD') || this.keys.has('ArrowRight'),
    };
    const m = this.toWorld(this.mouse.x, this.mouse.y);
    this.lastAim = Math.atan2(m.y - playerPos.y, m.x - playerPos.x);
    return { buttons, aimAngle: this.lastAim, fire: this.mouseDown };
  }

  private sampleTouch(): ControlSample {
    let buttons: Buttons = { up: false, down: false, left: false, right: false };
    if (this.moveStick) {
      const dx = (this.moveStick.cur.x - this.moveStick.start.x) / STICK_RADIUS;
      const dy = (this.moveStick.cur.y - this.moveStick.start.y) / STICK_RADIUS;
      buttons = {
        up: dy < -MOVE_THRESHOLD,
        down: dy > MOVE_THRESHOLD,
        left: dx < -MOVE_THRESHOLD,
        right: dx > MOVE_THRESHOLD,
      };
    }
    let fire = false;
    if (this.aimStick) {
      const dx = this.aimStick.cur.x - this.aimStick.start.x;
      const dy = this.aimStick.cur.y - this.aimStick.start.y;
      const mag = Math.hypot(dx, dy);
      if (mag > 8) this.lastAim = Math.atan2(dy, dx);
      fire = mag > STICK_RADIUS * FIRE_THRESHOLD;
    }
    return { buttons, aimAngle: this.lastAim, fire };
  }
}
```

- [ ] **Step 2: Implement renderer**

`packages/client/src/render.ts`:
```ts
import {
  ARENA_H, ARENA_W, MAX_HP, OBSTACLES, PLAYER_RADIUS, PROJECTILE_RADIUS, ROUNDS_TO_WIN,
  type GameState, type PlayerId, type Vec2,
} from '@blast/shared';

export interface DebugInfo {
  ping: number;
  pendingInputs: number;
  correction: number;
  snapshotAgeMs: number;
  lagOn: boolean;
}

export interface FrameData {
  localId: PlayerId;
  localPos: Vec2;
  localAim: number;
  localAlive: boolean;
  interp: GameState | null;
  predicted: GameState;
  countdownSec: number | null;
  banner: string | null;
  debug: DebugInfo | null;
}

const COLORS: [string, string] = ['#4fc3f7', '#ff8a65'];

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private shake = 0;
  private flash = 0;

  constructor(private canvas: HTMLCanvasElement) {
    canvas.width = ARENA_W;
    canvas.height = ARENA_H;
    this.ctx = canvas.getContext('2d')!;
  }

  screenToWorld(clientX: number, clientY: number): Vec2 {
    const r = this.canvas.getBoundingClientRect();
    // A hidden canvas (lobby/rematch screens) has a zero-size rect; dividing
    // by it yields NaN, which would poison aimAngle and get the input message
    // rejected by the server (closing the socket). Fall back to arena center.
    if (r.width === 0 || r.height === 0) return { x: ARENA_W / 2, y: ARENA_H / 2 };
    return {
      x: ((clientX - r.left) / r.width) * ARENA_W,
      y: ((clientY - r.top) / r.height) * ARENA_H,
    };
  }

  addShake(mag: number): void {
    this.shake = Math.min(20, this.shake + mag);
  }

  draw(f: FrameData): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = '#101418';
    ctx.fillRect(0, 0, ARENA_W, ARENA_H);
    if (this.shake > 0.5) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
      this.shake *= 0.88;
    }

    ctx.strokeStyle = '#1c232b';
    ctx.lineWidth = 1;
    for (let x = 0; x <= ARENA_W; x += 100) this.line(x, 0, x, ARENA_H);
    for (let y = 0; y <= ARENA_H; y += 100) this.line(0, y, ARENA_W, y);

    ctx.fillStyle = '#2e3a45';
    for (const o of OBSTACLES) ctx.fillRect(o.x, o.y, o.w, o.h);

    const auth = f.interp;
    if (auth) {
      for (const proj of auth.projectiles) {
        this.circle(proj.pos, PROJECTILE_RADIUS + 2, COLORS[proj.owner] + '55');
        this.circle(proj.pos, PROJECTILE_RADIUS, COLORS[proj.owner]);
      }
      const remote = auth.players[f.localId === 0 ? 1 : 0];
      if (remote.alive) this.drawShip(remote.pos, remote.aimAngle, COLORS[remote.id]);
    }
    // Muzzle-flash prediction: our own shots render translucently from the
    // predicted state until the authoritative copy (same id) arrives.
    {
      const authIds = new Set((auth?.projectiles ?? []).map((p) => p.id));
      for (const proj of f.predicted.projectiles) {
        if (proj.owner === f.localId && !authIds.has(proj.id)) {
          this.circle(proj.pos, PROJECTILE_RADIUS, COLORS[f.localId] + '88');
        }
      }
    }
    if (f.localAlive) this.drawShip(f.localPos, f.localAim, COLORS[f.localId]);
    ctx.restore();

    this.drawHud(f);
  }

  private line(x1: number, y1: number, x2: number, y2: number): void {
    this.ctx.beginPath();
    this.ctx.moveTo(x1, y1);
    this.ctx.lineTo(x2, y2);
    this.ctx.stroke();
  }

  private circle(pos: Vec2, r: number, color: string): void {
    this.ctx.beginPath();
    this.ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    this.ctx.fillStyle = color;
    this.ctx.fill();
  }

  private drawShip(pos: Vec2, aim: number, color: string): void {
    this.circle(pos, PLAYER_RADIUS, color);
    const ctx = this.ctx;
    ctx.strokeStyle = '#0a0d10';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    ctx.lineTo(pos.x + Math.cos(aim) * PLAYER_RADIUS, pos.y + Math.sin(aim) * PLAYER_RADIUS);
    ctx.stroke();
  }

  private drawHud(f: FrameData): void {
    const ctx = this.ctx;
    const hudState = f.interp ?? f.predicted;

    for (const id of [0, 1] as const) {
      const x0 = id === 0 ? 30 : ARENA_W - 30 - MAX_HP * 34;
      for (let i = 0; i < MAX_HP; i++) {
        ctx.fillStyle = i < hudState.players[id].hp ? COLORS[id] : '#2e3a45';
        ctx.fillRect(x0 + i * 34, 24, 26, 10);
      }
    }
    ctx.fillStyle = '#e8edf2';
    ctx.font = 'bold 36px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(`${hudState.roundWins[0]}  –  ${hudState.roundWins[1]}`, ARENA_W / 2, 48);
    ctx.font = '16px system-ui';
    ctx.fillText(`first to ${ROUNDS_TO_WIN}`, ARENA_W / 2, 72);

    if (f.countdownSec !== null) {
      ctx.font = 'bold 120px system-ui';
      ctx.fillStyle = '#ffd54f';
      ctx.fillText(String(f.countdownSec), ARENA_W / 2, ARENA_H / 2 - 60);
    }
    if (f.banner) {
      ctx.font = 'bold 32px system-ui';
      ctx.fillStyle = '#e8edf2';
      ctx.fillText(f.banner, ARENA_W / 2, ARENA_H / 2 + 120);
    }

    if (f.debug) {
      if (f.debug.correction > 1) this.flash = 1;
      if (this.flash > 0.02) {
        ctx.strokeStyle = `rgba(255, 60, 60, ${this.flash})`;
        ctx.lineWidth = 12;
        ctx.strokeRect(6, 6, ARENA_W - 12, ARENA_H - 12);
        this.flash *= 0.9;
      }
      ctx.textAlign = 'left';
      ctx.font = '18px monospace';
      ctx.fillStyle = '#9fb3c8';
      const lines = [
        `ping        ${f.debug.ping} ms${f.debug.lagOn ? '  (artificial lag ON)' : ''}`,
        `snapshot    ${f.debug.snapshotAgeMs} ms old`,
        `pending in  ${f.debug.pendingInputs}`,
        `correction  ${f.debug.correction.toFixed(2)} px`,
        `keys: [\`] debug  [1] lag off  [2] 100ms  [3] 200ms+jitter+loss`,
      ];
      lines.forEach((l, i) => ctx.fillText(l, 24, ARENA_H - 24 - (lines.length - 1 - i) * 24));
    }
  }
}
```

- [ ] **Step 3: Typecheck**

Run: `pnpm --filter @blast/client typecheck`
Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "feat(client): twin-stick/keyboard controls and canvas renderer with debug overlay"
```

---

### Task 15: Client — game orchestration, screens, playable build

**Files:**
- Create: `packages/client/src/screens.ts`, `packages/client/src/game.ts`
- Modify: `packages/client/src/main.ts` (replace placeholder)
- Verify: typecheck + manual two-window playtest (the lag lab acceptance test)

**Interfaces:**
- Consumes: everything from Tasks 11–14.
- Produces:
  - `screens.ts`: `el(id: string): HTMLElement` (throws on missing), `showScreen(name: 'menu' | 'lobby' | 'game' | 'rematch'): void`.
  - `class Game`: `constructor(net: NetClient, playerId: PlayerId, canvas: HTMLCanvasElement)`, `start()`, `stop()`, `handleServerMsg(msg: ServerMsg)`, `resync(state: GameState, playerId: PlayerId)` (used by Task 16), `setBanner(text: string | null)`, `onPhase: (phase: Phase, state: GameState) => void` callback for screen transitions.
  - The 30 Hz input pipeline: sample controls → stamp `seq` → predict locally → send last-3 input bundle. Send-rate slew: compare `sentSeq - ackedSeq` against the RTT-implied in-flight count; run 5% fast when the server is starving, 5% slow when over-buffered.
  - RTT measured from input send time to the snapshot acking it (no extra protocol).
  - Debug hotkeys: `` ` `` toggles overlay; `1`/`2`/`3` set lag presets (off / 50 ms each way / 100 ms + 20 jitter + 2% loss each way).

- [ ] **Step 1: Implement screens helper**

`packages/client/src/screens.ts`:
```ts
const SCREENS = ['menu', 'lobby', 'game', 'rematch'] as const;
export type ScreenName = (typeof SCREENS)[number];

export function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing element #${id}`);
  return e;
}

export function showScreen(name: ScreenName): void {
  for (const s of SCREENS) el(s).classList.toggle('hidden', s !== name);
}
```

- [ ] **Step 2: Implement the Game orchestrator**

`packages/client/src/game.ts`:
```ts
import {
  MAX_HP, TICK_MS, TICK_RATE, createInitialState,
  type GameState, type InputCommand, type Phase, type PlayerId, type ServerMsg,
} from '@blast/shared';
import type { NetClient } from './net';
import { Predictor } from './predict';
import { InterpolationBuffer } from './interp';
import { Controls } from './controls';
import { Renderer } from './render';
import type { FrameData } from './render';

const INTERP_DELAY_MS = 100;
const INPUT_BUNDLE = 3;

export class Game {
  onPhase: (phase: Phase, state: GameState) => void = () => {};

  private predictor: Predictor;
  private interp = new InterpolationBuffer(INTERP_DELAY_MS);
  private controls = new Controls();
  private renderer: Renderer;
  private seq = 0;
  private recent: InputCommand[] = [];
  private sendInterval = TICK_MS;
  private acc = 0;
  private last = 0;
  private raf = 0;
  private running = false;
  private sentAt = new Map<number, number>();
  private rttMs = 0;
  private lastSnapshotAt = 0;
  private banner: string | null = null;
  private bannerTimer: ReturnType<typeof setTimeout> | null = null;
  private debugVisible = false;
  private lastHp: [number, number] = [MAX_HP, MAX_HP];

  constructor(private net: NetClient, private playerId: PlayerId, canvas: HTMLCanvasElement) {
    this.predictor = new Predictor(playerId, createInitialState());
    this.renderer = new Renderer(canvas);
    this.controls.attach(canvas, (x, y) => this.renderer.screenToWorld(x, y));
    window.addEventListener('keydown', this.hotkeys);
  }

  start(): void {
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.hotkeys);
    this.controls.detach();
  }

  setBanner(text: string | null): void {
    this.banner = text;
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = null;
  }

  /** Reset all netcode state to an authoritative server state (rejoin). */
  resync(state: GameState, playerId: PlayerId): void {
    this.playerId = playerId;
    this.predictor = new Predictor(playerId, state);
    this.interp = new InterpolationBuffer(INTERP_DELAY_MS);
    this.recent = [];
    this.sentAt.clear();
    this.banner = null;
  }

  handleServerMsg(msg: ServerMsg): void {
    switch (msg.t) {
      case 'snapshot': {
        this.predictor.onSnapshot(msg.state, msg.lastProcessedSeq);
        this.interp.push(msg.state, performance.now());
        this.lastSnapshotAt = performance.now();
        const acked = msg.lastProcessedSeq[this.playerId];
        const at = this.sentAt.get(acked);
        if (at !== undefined) {
          this.rttMs = performance.now() - at;
          for (const k of this.sentAt.keys()) if (k <= acked) this.sentAt.delete(k);
        }
        const expectedInFlight = Math.ceil(this.rttMs / TICK_MS) + 1;
        const backlog = this.seq - acked;
        if (backlog > expectedInFlight + 2) this.sendInterval = TICK_MS * 1.05;
        else if (backlog < expectedInFlight) this.sendInterval = TICK_MS * 0.95;
        else this.sendInterval = TICK_MS;
        for (const p of msg.state.players) {
          if (p.hp < this.lastHp[p.id]) this.renderer.addShake(10);
          this.lastHp[p.id] = p.hp;
        }
        this.onPhase(msg.state.phase, msg.state);
        break;
      }
      case 'round_over': {
        this.setBanner(`Round over   ${msg.roundWins[0]} : ${msg.roundWins[1]}`);
        this.bannerTimer = setTimeout(() => (this.banner = null), 1800);
        break;
      }
      case 'opponent_left':
        this.setBanner('Opponent disconnected — waiting…');
        break;
      case 'opponent_joined':
        this.setBanner(null);
        break;
      default:
        break;
    }
  }

  private hotkeys = (e: KeyboardEvent): void => {
    if (e.code === 'Backquote') this.debugVisible = !this.debugVisible;
    else if (e.code === 'Digit1') this.setLag(0, 0, 0);
    else if (e.code === 'Digit2') this.setLag(50, 0, 0);
    else if (e.code === 'Digit3') this.setLag(100, 20, 0.02);
  };

  private setLag(delayMs: number, jitterMs: number, loss: number): void {
    Object.assign(this.net.sendLag.settings, { delayMs, jitterMs, loss });
    Object.assign(this.net.recvLag.settings, { delayMs, jitterMs, loss });
  }

  private frame = (now: number): void => {
    if (!this.running) return;
    const dt = Math.min(100, now - this.last);
    this.last = now;
    this.acc += dt;
    while (this.acc >= this.sendInterval) {
      this.acc -= this.sendInterval;
      this.netTick();
    }
    this.predictor.decayOffset(dt / 1000);
    this.render(now);
    this.raf = requestAnimationFrame(this.frame);
  };

  private netTick(): void {
    const sample = this.controls.sample(this.predictor.renderPos());
    this.seq += 1;
    const cmd: InputCommand = {
      seq: this.seq,
      tick: this.predictor.state.tick,
      buttons: sample.buttons,
      aimAngle: sample.aimAngle,
      fire: sample.fire,
    };
    this.predictor.applyLocalInput(cmd);
    this.recent.push(cmd);
    if (this.recent.length > INPUT_BUNDLE) this.recent.shift();
    this.sentAt.set(cmd.seq, performance.now());
    this.net.send({ t: 'input', inputs: [...this.recent] });
  }

  private render(now: number): void {
    const interpState = this.interp.sample(now);
    const me = this.predictor.state.players[this.playerId];
    const authPhase = interpState?.phase ?? this.predictor.state.phase;
    const frame: FrameData = {
      localId: this.playerId,
      localPos: this.predictor.renderPos(),
      localAim: me.aimAngle,
      localAlive: me.alive,
      interp: interpState,
      predicted: this.predictor.state,
      countdownSec: authPhase === 'countdown' && interpState
        ? Math.max(1, Math.ceil(interpState.countdown / TICK_RATE))
        : null,
      banner: this.banner,
      debug: this.debugVisible
        ? {
            ping: Math.round(this.rttMs),
            pendingInputs: this.predictor.pending.length,
            correction: this.predictor.lastCorrection,
            snapshotAgeMs: Math.round(now - this.lastSnapshotAt),
            lagOn: this.net.sendLag.settings.delayMs > 0,
          }
        : null,
    };
    this.renderer.draw(frame);
  }
}
```

- [ ] **Step 3: Implement main**

Replace `packages/client/src/main.ts`:
```ts
import type { PlayerId, ServerMsg } from '@blast/shared';
import { NetClient } from './net';
import { Game } from './game';
import { el, showScreen } from './screens';

const WS_URL: string =
  (import.meta.env.VITE_WS_URL as string | undefined) ??
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;

const net = new NetClient();
let game: Game | null = null;
let wantedPractice = false;
let connected = false;

function startGame(playerId: PlayerId): void {
  game?.stop();
  game = new Game(net, playerId, el('canvas') as HTMLCanvasElement);
  game.onPhase = (phase, state) => {
    if (phase === 'match_over' && state.winner !== null) {
      if (!el('rematch').classList.contains('hidden')) return; // already shown
      const iWon = state.winner === playerId;
      el('result').textContent = iWon ? 'VICTORY' : 'DEFEAT';
      showScreen('rematch');
    } else if (
      (phase === 'countdown' || phase === 'playing') &&
      el('game').classList.contains('hidden')
    ) {
      // covers: opponent joined while we sat in the lobby; rematch accepted.
      showScreen('game');
    }
  };
  game.start();
  showScreen('game');
}

function saveRejoin(code: string, token: string): void {
  sessionStorage.setItem('rejoin', JSON.stringify({ code, token }));
}

function handleMsg(msg: ServerMsg): void {
  switch (msg.t) {
    case 'room_created':
      saveRejoin(msg.code, msg.token);
      if (wantedPractice) {
        startGame(msg.playerId);
      } else {
        el('room-code').textContent = msg.code;
        // Pre-create the game so the creator is live the moment someone joins,
        // then flip back to the lobby screen until that happens:
        startGame(msg.playerId);
        showScreen('lobby');
      }
      break;
    case 'joined':
      saveRejoin(msg.code, msg.token);
      startGame(msg.playerId);
      break;
    case 'opponent_joined':
      showScreen('game');
      break;
    case 'error':
      el('menu-error').textContent = msg.message;
      showScreen('menu');
      break;
    default:
      break;
  }
  game?.handleServerMsg(msg);
}

function ensureConnected(then: () => void): void {
  if (connected) {
    then();
    return;
  }
  net.onOpen = () => {
    connected = true;
    then();
  };
  net.connect(WS_URL);
}

net.onMessage = handleMsg;
net.onClose = () => {
  connected = false;
  // A raw socket close (e.g. the server process died) delivers no
  // opponent_left message, so surface the drop here. Task 16 upgrades this
  // to an auto-rejoin flow.
  game?.setBanner('Disconnected — reconnecting…');
};

el('btn-create').addEventListener('click', () => {
  wantedPractice = false;
  ensureConnected(() => net.send({ t: 'create_room', vsBot: false }));
});
el('btn-practice').addEventListener('click', () => {
  wantedPractice = true;
  ensureConnected(() => net.send({ t: 'create_room', vsBot: true }));
});
el('btn-join').addEventListener('click', () => {
  const code = (el('join-code') as HTMLInputElement).value.trim();
  if (!code) return;
  wantedPractice = false;
  ensureConnected(() => net.send({ t: 'join_room', code }));
});
el('btn-rematch').addEventListener('click', () => net.send({ t: 'rematch' }));
el('btn-menu').addEventListener('click', () => location.reload());
```

- [ ] **Step 4: Typecheck and build**

Run: `pnpm --filter @blast/client typecheck && pnpm build`
Expected: clean typecheck; Vite build outputs `packages/client/dist`.

- [ ] **Step 5: Manual playtest — the lag lab**

1. Terminal A: `pnpm dev:server` — server on :8080.
2. Terminal B: `pnpm dev:client` — Vite on :5173.
3. Open two browser windows at `http://localhost:5173`. Window 1: Create Room. Window 2: Join with the code. Verify: countdown plays, both ships move (WASD), shots fire (mouse), hits flash + shake, rounds score, match ends at 5, rematch works.
4. Press `` ` `` in window 1 to open the debug overlay, then `3` (100 ms + jitter + loss each way). Verify: **own movement still feels instant**, the correction readout stays < 1 px while free-moving (flash only on wall slides/knock interactions), remote ship stays smooth (no teleporting), ping reads ≈ 200 ms +.
5. Practice vs Bot from the menu: bot chases, strafes, and shoots.
6. DevTools device emulation (touch): left-half drag moves, right-half drag aims, full deflection fires.
7. Kill the server mid-match (Ctrl-C Terminal A): both windows show the disconnect banner. (Auto-rejoin lands in Task 16.)

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(client): playable game loop with lag lab and screen flow"
```

---

### Task 16: Reconnect — pause, forfeit, rejoin tokens

**Files:**
- Modify: `packages/server/src/room.ts`, `packages/server/src/app.ts`, `packages/client/src/main.ts`
- Test: `packages/server/src/room.test.ts` (append)

**Interfaces:**
- Consumes: everything existing.
- Produces:
  - `Room.rejoin(token: string, conn: PlayerConn): PlayerId | null` — reattaches the disconnected slot by token, unpauses, sends `rejoined {playerId, state}` to the rejoiner and `opponent_joined` to the other player.
  - Pause semantics: a mid-match disconnect (`countdown`/`playing`/`round_over`) freezes the sim (`tick()` returns early; snapshots stop). After 30 s of pause (`FORFEIT_TICKS`, defined in `packages/shared/src/constants.ts` as `30 * TICK_RATE`) the remaining player wins by forfeit (`match_over` + event).
  - While a round is paused (`playing`/`round_over`), `addPlayer` refuses to fill the vacated slot and returns `null`, so the rejoin token stays valid until forfeit fires instead of being stolen by a fresh `join_room`.
  - `app.ts` routes `rejoin` to `lobby.get(code)?.rejoin(...)`.
  - Client: on socket close while in a room, retries every 2 s using the sessionStorage token; on `rejoined`, calls `game.resync(...)`.

- [ ] **Step 1: Write the failing tests**

Append to `packages/server/src/room.test.ts`:
```ts
import { TICK_RATE } from '@blast/shared';

describe('Room reconnect', () => {
  function activeRoom() {
    const ctx = fullRoom();
    for (let i = 0; i < COUNTDOWN_TICKS; i++) ctx.room.tick();
    expect(ctx.room.state.phase).toBe('playing');
    return ctx;
  }

  it('pauses the sim when a player disconnects mid-match', () => {
    const { room } = activeRoom();
    const tickBefore = room.state.tick;
    room.removePlayer(1);
    for (let i = 0; i < 10; i++) room.tick();
    expect(room.state.tick).toBe(tickBefore);
  });

  it('rejoin by token resumes the same match', () => {
    const { room, p1 } = activeRoom();
    room.state.roundWins = [2, 1];
    room.removePlayer(1);
    const back = new FakeConn();
    const id = room.rejoin(p1.token, back);
    expect(id).toBe(1);
    expect(back.msgs.some((m) => m.t === 'rejoined' && m.state.roundWins[0] === 2)).toBe(true);
    const tickBefore = room.state.tick;
    for (let i = 0; i < 5; i++) room.tick();
    expect(room.state.tick).toBe(tickBefore + 5);
  });

  it('rejects a bad token or an occupied slot', () => {
    const { room, p1 } = activeRoom();
    expect(room.rejoin('wrong-token', new FakeConn())).toBeNull();
    room.removePlayer(1);
    room.rejoin(p1.token, new FakeConn());
    expect(room.rejoin(p1.token, new FakeConn())).toBeNull();
  });

  it('forfeits to the remaining player after 30 seconds paused', () => {
    const { room, c0 } = activeRoom();
    room.removePlayer(1);
    for (let i = 0; i < 30 * TICK_RATE + 1; i++) room.tick();
    expect(room.state.phase).toBe('match_over');
    expect(room.state.winner).toBe(0);
    expect(c0.msgs.some((m) => m.t === 'match_over' && m.winner === 0)).toBe(true);
  });

  it('does not pause when leaving outside a match', () => {
    const { room } = fullRoom(); // countdown started but let's end it
    room.state.phase = 'match_over';
    room.removePlayer(1);
    const t = room.state.tick;
    room.tick();
    expect(room.state.tick).toBe(t + 1);
  });
});
```

- [ ] **Step 2: Run tests to verify the new ones fail**

Run: `pnpm vitest run packages/server/src/room.test.ts`
Expected: new suite FAILS (`rejoin` is not a function; sim does not pause).

- [ ] **Step 3: Implement server side**

In `packages/shared/src/constants.ts`, add next to the other tick constants:
```ts
export const FORFEIT_TICKS = 30 * TICK_RATE; // 30 s of pause before forfeit
```

In `packages/server/src/room.ts`, import it alongside the other shared constants:
```ts
import { FORFEIT_TICKS } from '@blast/shared'; // merge into the existing import list
```

Add fields:
```ts
  private paused = false;
  private pausedTicks = 0;
```

Replace `removePlayer` with:
```ts
  removePlayer(id: PlayerId): void {
    if (this.conns[id] === null || this.isBot[id]) return;
    this.conns[id] = null;
    const other = this.conns[id === 0 ? 1 : 0];
    if (other) other.send({ t: 'opponent_left' });
    const midMatch = this.state.phase === 'countdown'
      || this.state.phase === 'playing'
      || this.state.phase === 'round_over';
    if (midMatch && other) {
      this.paused = true;
      this.pausedTicks = 0;
    }
    if (!this.hasHumans()) this.emptySince = Date.now();
  }
```

Add at the top of `tick()`:
```ts
    if (this.paused) {
      this.pausedTicks += 1;
      if (this.pausedTicks >= FORFEIT_TICKS) this.forfeit();
      return;
    }
```

`addPlayer` must also refuse to fill a slot while the room is paused mid-round, so the vacated slot stays reserved for the rejoin token holder until forfeit fires:
```ts
  addPlayer(conn: PlayerConn): { playerId: PlayerId; token: string } | null {
    const slot: PlayerId | null = this.conns[0] === null ? 0 : this.conns[1] === null ? 1 : null;
    if (slot === null) return null;
    if (this.paused && (this.state.phase === 'playing' || this.state.phase === 'round_over')) return null;
    // ...rest of addPlayer unchanged
  }
```
The pre-match countdown is excluded from the guard: nothing is at stake yet, so a fresh join there proceeds normally, same as before.

Add methods:
```ts
  rejoin(token: string, conn: PlayerConn): PlayerId | null {
    const idx = this.tokens.indexOf(token);
    if (idx === -1) return null;
    const id = idx as PlayerId;
    if (this.conns[id] !== null) return null;
    this.conns[id] = conn;
    this.emptySince = null;
    this.paused = false;
    this.pausedTicks = 0;
    conn.send({ t: 'rejoined', playerId: id, state: cloneState(this.state) });
    const other = this.conns[id === 0 ? 1 : 0];
    if (other) other.send({ t: 'opponent_joined' });
    return id;
  }

  private forfeit(): void {
    this.paused = false;
    const remaining = this.conns[0] !== null ? 0 : this.conns[1] !== null ? 1 : null;
    this.state.phase = 'match_over';
    this.state.winner = remaining;
    if (remaining !== null) this.broadcast({ t: 'match_over', winner: remaining });
  }
```

In `packages/server/src/app.ts`, replace the `rejoin` case with:
```ts
        case 'rejoin': {
          if (session) return;
          const room = lobby.get(msg.code);
          const playerId = room?.rejoin(msg.token, conn);
          if (!room || playerId === null || playerId === undefined) {
            send({ t: 'error', message: 'Cannot rejoin' });
            return;
          }
          session = { room, playerId };
          break;
        }
```

- [ ] **Step 4: Run server tests**

Run: `pnpm vitest run packages/server`
Expected: all suites pass, including the new reconnect describe block.

- [ ] **Step 5: Implement client auto-rejoin**

In `packages/client/src/main.ts`, replace the `net.onClose` assignment with:
```ts
let rejoinTimer: ReturnType<typeof setTimeout> | null = null;

function tryRejoin(): void {
  const saved = sessionStorage.getItem('rejoin');
  if (!saved || !game) return;
  const { code, token } = JSON.parse(saved) as { code: string; token: string };
  game.setBanner('Reconnecting…');
  net.onOpen = () => {
    connected = true;
    net.send({ t: 'rejoin', code, token });
  };
  net.connect(WS_URL);
}

net.onClose = () => {
  connected = false;
  if (game) {
    if (rejoinTimer) clearTimeout(rejoinTimer);
    rejoinTimer = setTimeout(tryRejoin, 2000);
  }
};
```
and add a `rejoined` case to `handleMsg`:
```ts
    case 'rejoined':
      game?.resync(msg.state, msg.playerId);
      showScreen('game');
      break;
```

- [ ] **Step 6: Manual verification**

Repeat the two-window playtest; mid-match, reload window 2 — it should return to the match within ~2 s with the score intact while window 1 shows the pause banner. Leave window 2 closed instead: window 1 wins by forfeit after 30 s.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat: mid-match pause, 30s forfeit, and token-based rejoin"
```

---

### Task 17: End-to-end integration test and README

**Files:**
- Create: `packages/server/src/integration.test.ts`, `README.md`
- Modify: `packages/shared/package.json` (nothing) — none beyond the two creates.

**Interfaces:**
- Consumes: `createApp`, the full protocol.
- Produces: proof that two real WebSocket clients play one server: room flow, input → hit → hp loss, consistent snapshots on both ends. The match state machine at full length is already unit-tested (Task 4); this test only needs to observe damage happening end-to-end.

- [ ] **Step 1: Write the integration test**

`packages/server/src/integration.test.ts`:
```ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { AddressInfo } from 'node:net';
import { createApp } from './app';
import { nullInput, type ServerMsg } from '@blast/shared';

let app: ReturnType<typeof createApp>;
let port: number;

beforeAll(async () => {
  app = createApp();
  await new Promise<void>((resolve) => app.server.listen(0, resolve));
  port = (app.server.address() as AddressInfo).port;
});

afterAll(() => app.shutdown());

function connect(): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

function nextMsg(ws: WebSocket, pred: (m: ServerMsg) => boolean, timeoutMs = 8000): Promise<ServerMsg> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    const onMsg = (data: WebSocket.RawData) => {
      const msg = JSON.parse(String(data)) as ServerMsg;
      if (pred(msg)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(msg);
      }
    };
    ws.on('message', onMsg);
  });
}

describe('end to end', () => {
  it('two clients: join, fight, observe authoritative damage on both ends', async () => {
    const a = await connect();
    a.send(JSON.stringify({ t: 'create_room', vsBot: false }));
    const created = await nextMsg(a, (m) => m.t === 'room_created');
    if (created.t !== 'room_created') throw new Error('unreachable');

    const b = await connect();
    b.send(JSON.stringify({ t: 'join_room', code: created.code }));
    await nextMsg(b, (m) => m.t === 'joined');

    // Wait for live play.
    await nextMsg(a, (m) => m.t === 'snapshot' && m.state.phase === 'playing');

    // Put both players in the open top lane so shots connect (test-only nudge).
    const room = app.lobby.get(created.code)!;
    room.state.players[0].pos = { x: 300, y: 80 };
    room.state.players[1].pos = { x: 1300, y: 80 };

    // Client A fires right at B, 30 Hz, seq increasing.
    let seq = 0;
    const firing = setInterval(() => {
      seq += 1;
      a.send(JSON.stringify({
        t: 'input',
        inputs: [{ ...nullInput(), seq, tick: seq, aimAngle: 0, fire: true }],
      }));
    }, 33);

    try {
      const hit = await nextMsg(
        b,
        (m) => m.t === 'snapshot' && m.state.players[1].hp < 3,
      );
      expect(hit.t).toBe('snapshot');
      const mirror = await nextMsg(
        a,
        (m) => m.t === 'snapshot' && m.state.players[1].hp < 3,
      );
      expect(mirror.t).toBe('snapshot');
    } finally {
      clearInterval(firing);
      a.close();
      b.close();
    }
  }, 15000);
});
```

- [ ] **Step 2: Run it**

Run: `pnpm vitest run packages/server/src/integration.test.ts`
Expected: 1 passed (takes a few seconds of real time — the room runs its real 30 Hz loop).

- [ ] **Step 3: Run the ENTIRE suite**

Run: `pnpm test`
Expected: every suite in all three packages green.

- [ ] **Step 4: Write the README**

`README.md`:
```markdown
# Blast Radius

A 2-player top-down arena duel with real netcode: authoritative 30 Hz server,
client-side prediction, server reconciliation, and 100 ms snapshot interpolation —
playable and smooth at 200 ms simulated ping.

## Run it

    pnpm install
    pnpm dev:server   # terminal 1 → ws://localhost:8080
    pnpm dev:client   # terminal 2 → http://localhost:5173

Open two browser windows, Create Room in one, Join with the code in the other.
Or hit **Practice vs Bot** and play solo.

Production build: `pnpm build && pnpm start` — one Node process serves the
built client and the WebSocket endpoint on `PORT` (default 8080).

## The lag lab

In-game, press `` ` `` for the debug overlay, then:

- `1` — artificial lag off
- `2` — 100 ms round-trip
- `3` — 200 ms round-trip + 40 ms jitter + 2% loss

Watch the overlay: your own movement never lags (prediction), the `correction`
readout stays near zero while free-moving (reconciliation agrees with the
server), and the enemy ship stays smooth (interpolation). The red border flash
marks any reconciliation correction over one pixel.

## Architecture

    packages/shared   pure deterministic sim (step, state, protocol) — runs on BOTH sides
    packages/server   rooms, fixed-timestep tick loop, snapshots, bot, lobby
    packages/client   prediction, reconciliation, interpolation, canvas renderer

Clients send sequence-numbered inputs (bundled ×3 against loss); the server
consumes one per tick, steps the shared sim, and broadcasts 15 Hz snapshots
with per-player `lastProcessedSeq`. Clients replay unacknowledged inputs on
top of each snapshot; divergence is smoothed over ~100 ms. Disconnects pause
the match for up to 30 s (token rejoin), then forfeit.

Tests: `pnpm test` — sim determinism, movement/combat, room input queueing,
prediction/reconciliation, interpolation, lobby, websocket app, end-to-end.

## Next phases (separate specs)

1. Web deploy: Fly.io/Railway, WSS behind TLS, custom domain.
2. Play Store: Capacitor wrap of `packages/client`, store assets, signing.
3. ML bot: swap `bot.ts` think() for a learned policy — the input pipeline is
   already identical to a human's.
```

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "test: end-to-end websocket integration; docs: README"
```

---

## Verification (whole plan)

1. `pnpm test` — all suites green.
2. `pnpm --filter @blast/shared typecheck && pnpm --filter @blast/server typecheck && pnpm --filter @blast/client typecheck` — clean.
3. `pnpm build && pnpm start` then open `http://localhost:8080` in two windows — full match over the production path (server serves client statics).
4. The Task 15 Step 5 lag-lab checklist passes at preset `3`.
