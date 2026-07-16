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
