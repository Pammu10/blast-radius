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
  debug: DebugInfo | null;
}

const COLORS: [string, string] = ['#4fd8ff', '#ff6a4d'];
const GLOWS: [string, string] = ['rgba(79, 216, 255, 0.9)', 'rgba(255, 106, 77, 0.9)'];
const ACCENT = '#c65bff';

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private shake = 0;
  private flash = 0;
  private lastCountdownSec: number | null = null;
  private countdownPulseAt = 0;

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
    const bgGrad = ctx.createRadialGradient(
      ARENA_W / 2, ARENA_H / 2, 0, ARENA_W / 2, ARENA_H / 2, ARENA_W * 0.7,
    );
    bgGrad.addColorStop(0, '#0d1420');
    bgGrad.addColorStop(1, '#05070a');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, ARENA_W, ARENA_H);
    if (this.shake > 0.5) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
      this.shake *= 0.88;
    }

    ctx.strokeStyle = 'rgba(120, 170, 220, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= ARENA_W; x += 100) this.line(x, 0, x, ARENA_H);
    for (let y = 0; y <= ARENA_H; y += 100) this.line(0, y, ARENA_W, y);

    ctx.fillStyle = '#232d3a';
    ctx.strokeStyle = 'rgba(120, 170, 220, 0.25)';
    ctx.lineWidth = 1;
    for (const o of OBSTACLES) {
      ctx.fillRect(o.x, o.y, o.w, o.h);
      ctx.strokeRect(o.x + 0.5, o.y + 0.5, o.w - 1, o.h - 1);
    }

    const auth = f.interp;
    if (auth) {
      for (const proj of auth.projectiles) {
        this.circle(proj.pos, PROJECTILE_RADIUS, COLORS[proj.owner], GLOWS[proj.owner]);
      }
      const remote = auth.players[f.localId === 0 ? 1 : 0];
      if (remote.alive) this.drawShip(remote.pos, remote.aimAngle, remote.id);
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
    if (f.localAlive) this.drawShip(f.localPos, f.localAim, f.localId);
    ctx.restore();

    this.drawHud(f);
  }

  private line(x1: number, y1: number, x2: number, y2: number): void {
    this.ctx.beginPath();
    this.ctx.moveTo(x1, y1);
    this.ctx.lineTo(x2, y2);
    this.ctx.stroke();
  }

  private circle(pos: Vec2, r: number, color: string, glow?: string): void {
    const ctx = this.ctx;
    ctx.save();
    if (glow) {
      ctx.shadowColor = glow;
      ctx.shadowBlur = 14;
    }
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  private drawShip(pos: Vec2, aim: number, id: PlayerId): void {
    this.circle(pos, PLAYER_RADIUS, COLORS[id], GLOWS[id]);
    const ctx = this.ctx;
    ctx.strokeStyle = 'rgba(5, 7, 10, 0.85)';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    ctx.lineTo(pos.x + Math.cos(aim) * PLAYER_RADIUS, pos.y + Math.sin(aim) * PLAYER_RADIUS);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, PLAYER_RADIUS + 3, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  private drawHud(f: FrameData): void {
    const ctx = this.ctx;
    const hudState = f.interp ?? f.predicted;

    for (const id of [0, 1] as const) {
      const dir = id === 0 ? 1 : -1;
      const x0 = id === 0 ? 30 : ARENA_W - 30;
      for (let i = 0; i < MAX_HP; i++) {
        const x = x0 + dir * i * 32;
        const w = 24;
        const alive = i < hudState.players[id].hp;
        ctx.save();
        if (alive) { ctx.shadowColor = GLOWS[id]; ctx.shadowBlur = 8; }
        ctx.fillStyle = alive ? COLORS[id] : 'rgba(255, 255, 255, 0.08)';
        const rx = dir === 1 ? x : x - w;
        this.roundRect(rx, 22, w, 12, 3);
        ctx.fill();
        ctx.restore();
      }
    }

    ctx.textAlign = 'center';
    ctx.fillStyle = '#eaf1f8';
    ctx.font = '800 38px "Segoe UI", system-ui, sans-serif';
    ctx.shadowColor = 'rgba(198, 91, 255, 0.5)';
    ctx.shadowBlur = 16;
    ctx.fillText(`${hudState.roundWins[0]}`, ARENA_W / 2 - 26, 46);
    ctx.fillText(`${hudState.roundWins[1]}`, ARENA_W / 2 + 26, 46);
    ctx.fillStyle = ACCENT;
    ctx.fillText('-', ARENA_W / 2, 46);
    ctx.shadowBlur = 0;
    ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(234, 241, 248, 0.45)';
    ctx.fillText(`FIRST TO ${ROUNDS_TO_WIN}`, ARENA_W / 2, 68);

    if (f.countdownSec !== null) {
      if (f.countdownSec !== this.lastCountdownSec) {
        this.lastCountdownSec = f.countdownSec;
        this.countdownPulseAt = performance.now();
      }
      const t = Math.min(1, (performance.now() - this.countdownPulseAt) / 220);
      const scale = 1.35 - 0.35 * t;
      ctx.save();
      ctx.translate(ARENA_W / 2, ARENA_H / 2 - 60);
      ctx.scale(scale, scale);
      ctx.font = '800 130px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = '#ffcf4f';
      ctx.shadowColor = 'rgba(255, 207, 79, 0.6)';
      ctx.shadowBlur = 30;
      ctx.fillText(String(f.countdownSec), 0, 0);
      ctx.restore();
    } else {
      this.lastCountdownSec = null;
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
      ctx.font = '18px ui-monospace, monospace';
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

  private roundRect(x: number, y: number, w: number, h: number, r: number): void {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}
