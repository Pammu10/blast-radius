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
