import { describe, expect, it } from 'vitest';
import { Room, type PlayerConn } from './room';
import {
  COUNTDOWN_TICKS, FORFEIT_TICKS, SNAPSHOT_EVERY, SPAWN_POINTS, nullInput,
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

  it('refuses to fill a paused mid-match slot, reserving it for the rejoin token', () => {
    const { room, p1 } = activeRoom();
    room.removePlayer(1);
    for (let i = 0; i < 5; i++) room.tick(); // time passes while paused, still short of forfeit
    expect(room.addPlayer(new FakeConn())).toBeNull();
    const back = new FakeConn();
    expect(room.rejoin(p1.token, back)).toBe(1);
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
    for (let i = 0; i < FORFEIT_TICKS + 1; i++) room.tick();
    expect(room.state.phase).toBe('match_over');
    expect(room.state.winner).toBe(0);
    expect(c0.msgs.some((m) => m.t === 'match_over' && m.winner === 0)).toBe(true);
  });

  it('rejoin clears stale pre-disconnect queued inputs', () => {
    const { room, p1 } = activeRoom();
    // Queued but never consumed before the disconnect: without a fix these
    // replay on resume as a few ticks of ghost movement.
    room.handleMessage(1, { t: 'input', inputs: [cmd(1, { buttons: { right: true } as never })] });
    room.removePlayer(1);
    const back = new FakeConn();
    expect(room.rejoin(p1.token, back)).toBe(1);
    const xBefore = room.state.players[1].pos.x;
    room.tick();
    expect(room.state.players[1].pos.x).toBe(xBefore);
  });

  it('rejoin resets lastConsumed to stop replaying a held-movement input', () => {
    const { room, p1 } = activeRoom();
    // Consumed (not just queued) before the disconnect: it lands in
    // lastConsumed and, on starvation, would keep being reused every tick
    // forever (not just decay from one tick of residual velocity).
    room.handleMessage(1, { t: 'input', inputs: [cmd(1, { buttons: { right: true } as never })] });
    room.tick();
    room.removePlayer(1);
    const back = new FakeConn();
    expect(room.rejoin(p1.token, back)).toBe(1);
    // No fresh input from the rejoined player. If lastConsumed still held
    // "right", velocity would keep re-accelerating toward max speed each
    // tick instead of decaying toward zero under friction.
    for (let i = 0; i < 30; i++) room.tick();
    expect(Math.abs(room.state.players[1].vel.x)).toBeLessThan(5);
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
