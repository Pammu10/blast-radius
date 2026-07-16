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
