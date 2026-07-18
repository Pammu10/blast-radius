import type { PlayerId, ServerMsg } from '@blast/shared';
import { NetClient } from './net';
import { Game } from './game';
import { el, showScreen } from './screens';
import { sfx } from './sfx';

const WS_URL: string =
  (import.meta.env.VITE_WS_URL as string | undefined) ??
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;

const net = new NetClient();
let game: Game | null = null;
let wantedPractice = false;
let connected = false;

function setLoading(btn: HTMLButtonElement, loading: boolean): void {
  btn.classList.toggle('btn-loading', loading);
  btn.disabled = loading;
}

function startGame(playerId: PlayerId): void {
  game?.stop();
  game = new Game(net, playerId, el('canvas') as HTMLCanvasElement);
  game.onBanner = (text) => {
    const banner = el('banner');
    banner.textContent = text ?? '';
    banner.classList.toggle('show', text !== null);
  };
  game.onPhase = (phase, state) => {
    if (phase === 'match_over' && state.winner !== null) {
      if (!el('rematch').classList.contains('hidden')) return; // already shown
      const iWon = state.winner === playerId;
      const result = el('result');
      result.textContent = iWon ? 'VICTORY' : 'DEFEAT';
      result.classList.toggle('win', iWon);
      result.classList.toggle('lose', !iWon);
      if (iWon) sfx.matchWin(); else sfx.matchLose();
      const stats = game?.getStats();
      if (stats) {
        el('stat-rounds').textContent = `${stats.roundWins[0]}-${stats.roundWins[1]}`;
        el('stat-shots').textContent = String(stats.shotsFired);
        const accuracy = stats.shotsFired > 0 ? Math.round((stats.hitsDealt / stats.shotsFired) * 100) : 0;
        el('stat-accuracy').textContent = `${accuracy}%`;
      }
      const rematchBtn = el('btn-rematch') as HTMLButtonElement;
      rematchBtn.disabled = false;
      rematchBtn.querySelector('.btn-label')!.textContent = 'Rematch';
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

function clearMenuButtons(): void {
  for (const id of ['btn-create', 'btn-practice', 'btn-join']) setLoading(el(id) as HTMLButtonElement, false);
}

function handleMsg(msg: ServerMsg): void {
  switch (msg.t) {
    case 'room_created':
      clearMenuButtons();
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
      clearMenuButtons();
      saveRejoin(msg.code, msg.token);
      startGame(msg.playerId);
      break;
    case 'opponent_joined':
      showScreen('game');
      break;
    case 'error':
      clearMenuButtons();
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
  } else {
    clearMenuButtons();
    el('menu-error').textContent = 'Could not connect. Check your connection and try again.';
  }
};

document.querySelectorAll<HTMLButtonElement>('.btn, .icon-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    sfx.click();
    sfx.startMusic();
  });
});

el('btn-create').addEventListener('click', () => {
  wantedPractice = false;
  el('menu-error').textContent = '';
  setLoading(el('btn-create') as HTMLButtonElement, true);
  ensureConnected(() => net.send({ t: 'create_room', vsBot: false }));
});
el('btn-practice').addEventListener('click', () => {
  wantedPractice = true;
  el('menu-error').textContent = '';
  setLoading(el('btn-practice') as HTMLButtonElement, true);
  ensureConnected(() => net.send({ t: 'create_room', vsBot: true }));
});
el('btn-join').addEventListener('click', () => {
  const code = (el('join-code') as HTMLInputElement).value.trim();
  if (!code) return;
  wantedPractice = false;
  el('menu-error').textContent = '';
  setLoading(el('btn-join') as HTMLButtonElement, true);
  ensureConnected(() => net.send({ t: 'join_room', code }));
});

el('btn-rematch').addEventListener('click', () => {
  const btn = el('btn-rematch') as HTMLButtonElement;
  btn.disabled = true;
  btn.querySelector('.btn-label')!.textContent = 'Waiting for opponent…';
  net.send({ t: 'rematch' });
});
el('btn-menu').addEventListener('click', () => location.reload());

el('btn-cancel-lobby').addEventListener('click', () => {
  game?.stop();
  game = null;
  sessionStorage.removeItem('rejoin');
  net.close();
  connected = false;
  showScreen('menu');
});

el('btn-copy').addEventListener('click', () => {
  const code = el('room-code').textContent ?? '';
  void navigator.clipboard.writeText(code);
  const btn = el('btn-copy');
  btn.setAttribute('title', 'Copied!');
  setTimeout(() => btn.setAttribute('title', 'Copy code'), 1500);
});

function setMuteIcons(muted: boolean): void {
  el('icon-sound-on').classList.toggle('hidden', muted);
  el('icon-sound-off').classList.toggle('hidden', !muted);
}
setMuteIcons(sfx.muted);
el('btn-mute').addEventListener('click', () => {
  sfx.setMuted(!sfx.muted);
  setMuteIcons(sfx.muted);
});

el('btn-help').addEventListener('click', () => el('help-modal').classList.remove('hidden'));
el('btn-help-close').addEventListener('click', () => el('help-modal').classList.add('hidden'));
el('help-modal').addEventListener('click', (e) => {
  if (e.target === el('help-modal')) el('help-modal').classList.add('hidden');
});
