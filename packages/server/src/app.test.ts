import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { connect as netConnect, type AddressInfo } from 'node:net';
import { createApp } from './app';
import { COUNTDOWN_TICKS, type ServerMsg } from '@blast/shared';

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

  it('gives a specific error when a room is paused reserving a slot for rejoin', async () => {
    const a = await connect();
    a.send(JSON.stringify({ t: 'create_room', vsBot: false }));
    const created = await nextMsg(a, (m) => m.t === 'room_created');
    if (created.t !== 'room_created') throw new Error('unreachable');

    const b = await connect();
    b.send(JSON.stringify({ t: 'join_room', code: created.code }));
    await nextMsg(b, (m) => m.t === 'joined');

    // Drive the room to mid-match directly (avoids a real-time wait for
    // the countdown) then simulate B disconnecting to reserve its slot.
    const room = app.lobby.get(created.code)!;
    for (let i = 0; i < COUNTDOWN_TICKS; i++) room.tick();
    expect(room.state.phase).toBe('playing');
    room.removePlayer(1);

    const c = await connect();
    c.send(JSON.stringify({ t: 'join_room', code: created.code }));
    const err = await nextMsg(c, (m) => m.t === 'error');
    if (err.t !== 'error') throw new Error('unreachable');
    expect(err.message).toBe('Room is waiting for a disconnected player');

    a.close();
    b.close();
    c.close();
  });

  it('closes the socket on malformed messages', async () => {
    const ws = await connect();
    const closed = new Promise<number>((resolve) => ws.on('close', (code) => resolve(code)));
    ws.send('garbage{{{');
    expect(await closed).toBe(4000);
  });

  it('serves /healthz with 200 regardless of client build state', async () => {
    const response = await new Promise<string>((resolve, reject) => {
      const sock = netConnect(port, '127.0.0.1', () => {
        sock.write('GET /healthz HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
      });
      let buf = '';
      sock.on('data', (d) => { buf += String(d); });
      sock.on('end', () => resolve(buf));
      sock.on('error', reject);
    });
    expect(response.startsWith('HTTP/1.1 200')).toBe(true);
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
