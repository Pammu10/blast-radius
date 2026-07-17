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
      // A failed rejoin (room forfeited/reaped) leaves a live Game behind:
      // stop its RAF loop/listeners/sends and drop the now-invalid token.
      // No-op for a plain menu error (e.g. bad join code), where no game exists yet.
      if (game) {
        game.stop();
        game = null;
        sessionStorage.removeItem('rejoin');
      }
      break;
    case 'rejoined':
      game?.resync(msg.state, msg.playerId);
      showScreen('game');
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
