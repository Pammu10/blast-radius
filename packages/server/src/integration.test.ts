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
