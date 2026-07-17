import {
  MAX_HP, TICK_MS, TICK_RATE, createInitialState,
  type GameState, type InputCommand, type Phase, type PlayerId, type ServerMsg,
} from '@blast/shared';
import type { NetClient } from './net';
import { Predictor } from './predict';
import { InterpolationBuffer } from './interp';
import { Controls } from './controls';
import { Renderer } from './render';
import type { FrameData } from './render';

const INTERP_DELAY_MS = 100;
const INPUT_BUNDLE = 3;

export class Game {
  onPhase: (phase: Phase, state: GameState) => void = () => {};

  private predictor: Predictor;
  private interp = new InterpolationBuffer(INTERP_DELAY_MS);
  private controls = new Controls();
  private renderer: Renderer;
  private seq = 0;
  private recent: InputCommand[] = [];
  private sendInterval = TICK_MS;
  private acc = 0;
  private last = 0;
  private raf = 0;
  private running = false;
  private sentAt = new Map<number, number>();
  private rttMs = 0;
  private lastSnapshotAt = 0;
  private banner: string | null = null;
  private bannerTimer: ReturnType<typeof setTimeout> | null = null;
  private debugVisible = false;
  private lastHp: [number, number] = [MAX_HP, MAX_HP];
  /** True while the opponent is disconnected and the server-side sim is paused (up to the forfeit window). */
  private opponentDisconnectPaused = false;

  constructor(private net: NetClient, private playerId: PlayerId, canvas: HTMLCanvasElement) {
    this.predictor = new Predictor(playerId, createInitialState());
    this.renderer = new Renderer(canvas);
    this.controls.attach(canvas, (x, y) => this.renderer.screenToWorld(x, y));
    window.addEventListener('keydown', this.hotkeys);
  }

  start(): void {
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.hotkeys);
    this.controls.detach();
  }

  setBanner(text: string | null): void {
    this.banner = text;
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = null;
  }

  /** Reset all netcode state to an authoritative server state (rejoin). */
  resync(state: GameState, playerId: PlayerId): void {
    this.playerId = playerId;
    this.predictor = new Predictor(playerId, state);
    this.interp = new InterpolationBuffer(INTERP_DELAY_MS);
    this.recent = [];
    this.sentAt.clear();
    this.banner = null;
    this.lastHp = [state.players[0].hp, state.players[1].hp];
    this.opponentDisconnectPaused = false;
  }

  handleServerMsg(msg: ServerMsg): void {
    switch (msg.t) {
      case 'snapshot': {
        // A snapshot means the server is ticking again - covers rejoin
        // resume and any other unpause path, not just opponent_joined.
        this.opponentDisconnectPaused = false;
        this.predictor.onSnapshot(msg.state, msg.lastProcessedSeq);
        this.interp.push(msg.state, performance.now());
        this.lastSnapshotAt = performance.now();
        const acked = msg.lastProcessedSeq[this.playerId];
        const at = this.sentAt.get(acked);
        if (at !== undefined) {
          this.rttMs = performance.now() - at;
          for (const k of this.sentAt.keys()) if (k <= acked) this.sentAt.delete(k);
        }
        const expectedInFlight = Math.ceil(this.rttMs / TICK_MS) + 1;
        const backlog = this.seq - acked;
        if (backlog > expectedInFlight + 2) this.sendInterval = TICK_MS * 1.05;
        else if (backlog < expectedInFlight) this.sendInterval = TICK_MS * 0.95;
        else this.sendInterval = TICK_MS;
        for (const p of msg.state.players) {
          if (p.hp < this.lastHp[p.id]) this.renderer.addShake(10);
          this.lastHp[p.id] = p.hp;
        }
        this.onPhase(msg.state.phase, msg.state);
        break;
      }
      case 'round_over': {
        this.setBanner(`Round over   ${msg.roundWins[0]} : ${msg.roundWins[1]}`);
        this.bannerTimer = setTimeout(() => (this.banner = null), 1800);
        break;
      }
      case 'opponent_left':
        this.opponentDisconnectPaused = true;
        this.setBanner('Opponent disconnected - waiting…');
        break;
      case 'opponent_joined':
        this.opponentDisconnectPaused = false;
        this.setBanner(null);
        break;
      default:
        break;
    }
  }

  private hotkeys = (e: KeyboardEvent): void => {
    if (e.code === 'Backquote') this.debugVisible = !this.debugVisible;
    else if (e.code === 'Digit1') this.setLag(0, 0, 0);
    else if (e.code === 'Digit2') this.setLag(50, 0, 0);
    else if (e.code === 'Digit3') this.setLag(100, 20, 0.02);
  };

  private setLag(delayMs: number, jitterMs: number, loss: number): void {
    Object.assign(this.net.sendLag.settings, { delayMs, jitterMs, loss });
    Object.assign(this.net.recvLag.settings, { delayMs, jitterMs, loss });
  }

  private frame = (now: number): void => {
    if (!this.running) return;
    const dt = Math.min(100, now - this.last);
    this.last = now;
    this.acc += dt;
    while (this.acc >= this.sendInterval) {
      this.acc -= this.sendInterval;
      this.netTick();
    }
    this.predictor.decayOffset(dt / 1000);
    this.render(now);
    this.raf = requestAnimationFrame(this.frame);
  };

  private netTick(): void {
    // Server-side sim is paused (opponent disconnected): don't sample, apply,
    // record, or send anything until a snapshot or opponent_joined proves
    // it's ticking again. Rendering keeps running via the RAF loop.
    if (this.opponentDisconnectPaused) return;
    const sample = this.controls.sample(this.predictor.renderPos());
    this.seq += 1;
    const cmd: InputCommand = {
      seq: this.seq,
      tick: this.predictor.state.tick,
      buttons: sample.buttons,
      aimAngle: sample.aimAngle,
      fire: sample.fire,
    };
    this.predictor.applyLocalInput(cmd);
    this.recent.push(cmd);
    if (this.recent.length > INPUT_BUNDLE) this.recent.shift();
    this.sentAt.set(cmd.seq, performance.now());
    this.net.send({ t: 'input', inputs: [...this.recent] });
  }

  private render(now: number): void {
    const interpState = this.interp.sample(now);
    const me = this.predictor.state.players[this.playerId];
    const authPhase = interpState?.phase ?? this.predictor.state.phase;
    const frame: FrameData = {
      localId: this.playerId,
      localPos: this.predictor.renderPos(),
      localAim: me.aimAngle,
      localAlive: me.alive,
      interp: interpState,
      predicted: this.predictor.state,
      countdownSec: authPhase === 'countdown' && interpState
        ? Math.max(1, Math.ceil(interpState.countdown / TICK_RATE))
        : null,
      banner: this.banner,
      debug: this.debugVisible
        ? {
            ping: Math.round(this.rttMs),
            pendingInputs: this.predictor.pending.length,
            correction: this.predictor.lastCorrection,
            snapshotAgeMs: Math.round(now - this.lastSnapshotAt),
            lagOn: this.net.sendLag.settings.delayMs > 0,
          }
        : null,
    };
    this.renderer.draw(frame);
  }
}
