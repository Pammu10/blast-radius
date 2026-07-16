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
