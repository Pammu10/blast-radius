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
            const message = room?.reservedForRejoin
              ? 'Room is waiting for a disconnected player'
              : 'Room not found or full';
            send({ t: 'error', message });
            return;
          }
          session = { room, playerId: joined.playerId };
          send({ t: 'joined', code: room.code, playerId: joined.playerId, token: joined.token });
          break;
        }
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
  if (url === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    return;
  }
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
