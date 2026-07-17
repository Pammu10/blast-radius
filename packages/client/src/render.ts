import {
  ARENA_H, ARENA_W, MAX_HP, OBSTACLES, PLAYER_RADIUS, PROJECTILE_RADIUS, ROUNDS_TO_WIN,
  type GameState, type PlayerId, type Vec2,
} from '@blast/shared';

export interface DebugInfo {
  ping: number;
  pendingInputs: number;
  correction: number;
  snapshotAgeMs: number;
  lagOn: boolean;
}

export interface FrameData {
  localId: PlayerId;
  localPos: Vec2;
  localAim: number;
  localAlive: boolean;
  interp: GameState | null;
  predicted: GameState;
  countdownSec: number | null;
  banner: string | null;
  debug: DebugInfo | null;
}

const COLORS: [string, string] = ['#4fc3f7', '#ff8a65'];

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private shake = 0;
  private flash = 0;

  constructor(private canvas: HTMLCanvasElement) {
    canvas.width = ARENA_W;
    canvas.height = ARENA_H;
    this.ctx = canvas.getContext('2d')!;
  }

  screenToWorld(clientX: number, clientY: number): Vec2 {
    const r = this.canvas.getBoundingClientRect();
    // A hidden canvas (lobby/rematch screens) has a zero-size rect; dividing
    // by it yields NaN, which would poison aimAngle and get the input message
    // rejected by the server (closing the socket). Fall back to arena center.
    if (r.width === 0 || r.height === 0) return { x: ARENA_W / 2, y: ARENA_H / 2 };
    return {
      x: ((clientX - r.left) / r.width) * ARENA_W,
      y: ((clientY - r.top) / r.height) * ARENA_H,
    };
  }

  addShake(mag: number): void {
    this.shake = Math.min(20, this.shake + mag);
  }

  draw(f: FrameData): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = '#101418';
    ctx.fillRect(0, 0, ARENA_W, ARENA_H);
    if (this.shake > 0.5) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
      this.shake *= 0.88;
    }

    ctx.strokeStyle = '#1c232b';
    ctx.lineWidth = 1;
    for (let x = 0; x <= ARENA_W; x += 100) this.line(x, 0, x, ARENA_H);
    for (let y = 0; y <= ARENA_H; y += 100) this.line(0, y, ARENA_W, y);

    ctx.fillStyle = '#2e3a45';
    for (const o of OBSTACLES) ctx.fillRect(o.x, o.y, o.w, o.h);

    const auth = f.interp;
    if (auth) {
      for (const proj of auth.projectiles) {
        this.circle(proj.pos, PROJECTILE_RADIUS + 2, COLORS[proj.owner] + '55');
        this.circle(proj.pos, PROJECTILE_RADIUS, COLORS[proj.owner]);
      }
      const remote = auth.players[f.localId === 0 ? 1 : 0];
      if (remote.alive) this.drawShip(remote.pos, remote.aimAngle, COLORS[remote.id]);
    }
    // Muzzle-flash prediction: our own shots render translucently from the
    // predicted state until the authoritative copy (same id) arrives.
    {
      const authIds = new Set((auth?.projectiles ?? []).map((p) => p.id));
      for (const proj of f.predicted.projectiles) {
        if (proj.owner === f.localId && !authIds.has(proj.id)) {
          this.circle(proj.pos, PROJECTILE_RADIUS, COLORS[f.localId] + '88');
        }
      }
    }
    if (f.localAlive) this.drawShip(f.localPos, f.localAim, COLORS[f.localId]);
    ctx.restore();

    this.drawHud(f);
  }

  private line(x1: number, y1: number, x2: number, y2: number): void {
    this.ctx.beginPath();
    this.ctx.moveTo(x1, y1);
    this.ctx.lineTo(x2, y2);
    this.ctx.stroke();
  }

  private circle(pos: Vec2, r: number, color: string): void {
    this.ctx.beginPath();
    this.ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    this.ctx.fillStyle = color;
    this.ctx.fill();
  }

  private drawShip(pos: Vec2, aim: number, color: string): void {
    this.circle(pos, PLAYER_RADIUS, color);
    const ctx = this.ctx;
    ctx.strokeStyle = '#0a0d10';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    ctx.lineTo(pos.x + Math.cos(aim) * PLAYER_RADIUS, pos.y + Math.sin(aim) * PLAYER_RADIUS);
    ctx.stroke();
  }

  private drawHud(f: FrameData): void {
    const ctx = this.ctx;
    const hudState = f.interp ?? f.predicted;

    for (const id of [0, 1] as const) {
      const x0 = id === 0 ? 30 : ARENA_W - 30 - MAX_HP * 34;
      for (let i = 0; i < MAX_HP; i++) {
        ctx.fillStyle = i < hudState.players[id].hp ? COLORS[id] : '#2e3a45';
        ctx.fillRect(x0 + i * 34, 24, 26, 10);
      }
    }
    ctx.fillStyle = '#e8edf2';
    ctx.font = 'bold 36px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(`${hudState.roundWins[0]}  -  ${hudState.roundWins[1]}`, ARENA_W / 2, 48);
    ctx.font = '16px system-ui';
    ctx.fillText(`first to ${ROUNDS_TO_WIN}`, ARENA_W / 2, 72);

    if (f.countdownSec !== null) {
      ctx.font = 'bold 120px system-ui';
      ctx.fillStyle = '#ffd54f';
      ctx.fillText(String(f.countdownSec), ARENA_W / 2, ARENA_H / 2 - 60);
    }
    if (f.banner) {
      ctx.font = 'bold 32px system-ui';
      ctx.fillStyle = '#e8edf2';
      ctx.fillText(f.banner, ARENA_W / 2, ARENA_H / 2 + 120);
    }

    if (f.debug) {
      if (f.debug.correction > 1) this.flash = 1;
      if (this.flash > 0.02) {
        ctx.strokeStyle = `rgba(255, 60, 60, ${this.flash})`;
        ctx.lineWidth = 12;
        ctx.strokeRect(6, 6, ARENA_W - 12, ARENA_H - 12);
        this.flash *= 0.9;
      }
      ctx.textAlign = 'left';
      ctx.font = '18px monospace';
      ctx.fillStyle = '#9fb3c8';
      const lines = [
        `ping        ${f.debug.ping} ms${f.debug.lagOn ? '  (artificial lag ON)' : ''}`,
        `snapshot    ${f.debug.snapshotAgeMs} ms old`,
        `pending in  ${f.debug.pendingInputs}`,
        `correction  ${f.debug.correction.toFixed(2)} px`,
        `keys: [\`] debug  [1] lag off  [2] 100ms  [3] 200ms+jitter+loss`,
      ];
      lines.forEach((l, i) => ctx.fillText(l, 24, ARENA_H - 24 - (lines.length - 1 - i) * 24));
    }
  }
}
