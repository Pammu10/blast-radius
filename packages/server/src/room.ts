import { randomUUID } from 'node:crypto';
import {
  FORFEIT_TICKS, INPUT_QUEUE_CAP, MAX_CATCHUP_TICKS, SNAPSHOT_EVERY, TICK_MS,
  beginCountdown, cloneState, createInitialState, nullInput, step,
  type ClientMsg, type GameState, type InputCommand, type PlayerId,
  type ServerMsg, type TickInputs,
} from '@blast/shared';
import { Bot } from './bot';

export interface PlayerConn {
  send(msg: ServerMsg): void;
}

export class Room {
  readonly code: string;
  state: GameState = createInitialState();
  emptySince: number | null = Date.now();

  protected conns: [PlayerConn | null, PlayerConn | null] = [null, null];
  protected isBot: [boolean, boolean] = [false, false];
  private tokens: [string, string] = [randomUUID(), randomUUID()];
  private queues: [InputCommand[], InputCommand[]] = [[], []];
  private lastReceivedSeq: [number, number] = [0, 0];
  private lastProcessedSeq: [number, number] = [0, 0];
  private lastConsumed: [InputCommand, InputCommand] = [nullInput(), nullInput()];
  private rematchVotes: [boolean, boolean] = [false, false];
  private timer: ReturnType<typeof setInterval> | null = null;
  private acc = 0;
  private lastTime = 0;
  private paused = false;
  private pausedTicks = 0;

  constructor(code: string, opts: { vsBot?: boolean } = {}) {
    this.code = code;
    if (opts.vsBot) {
      // Deferred import shape: Bot imports Room's types only, so this is cycle-safe.
      // Random per-room seed: otherwise every bot match plays out identically.
      this.conns[1] = new Bot(this, 1, (Math.random() * 2 ** 32) >>> 0);
      this.isBot[1] = true;
    }
  }

  addPlayer(conn: PlayerConn): { playerId: PlayerId; token: string } | null {
    const slot: PlayerId | null = this.conns[0] === null ? 0 : this.conns[1] === null ? 1 : null;
    if (slot === null) return null;
    // A pause reserves the vacated slot for the disconnected player's rejoin
    // token until forfeit fires. Only an in-progress round (playing/round_over)
    // carries state worth protecting; the pre-match countdown does not, so a
    // fresh join there is allowed to proceed normally.
    if (this.reservedForRejoin) return null;
    this.conns[slot] = conn;
    this.isBot[slot] = false;
    // A vacated slot may hold a departed player's session: mint a fresh
    // token and reset seq/queue state so the newcomer's inputs are accepted.
    this.tokens[slot] = randomUUID();
    this.queues[slot] = [];
    this.lastReceivedSeq[slot] = 0;
    this.lastProcessedSeq[slot] = 0;
    this.lastConsumed[slot] = nullInput();
    this.emptySince = null;
    this.paused = false;
    this.pausedTicks = 0;
    const other = this.conns[slot === 0 ? 1 : 0];
    if (other) other.send({ t: 'opponent_joined' });
    this.maybeStart();
    return { playerId: slot, token: this.tokens[slot] };
  }

  removePlayer(id: PlayerId): void {
    if (this.conns[id] === null || this.isBot[id]) return;
    this.conns[id] = null;
    const other = this.conns[id === 0 ? 1 : 0];
    if (other) other.send({ t: 'opponent_left' });
    const midMatch = this.state.phase === 'countdown'
      || this.state.phase === 'playing'
      || this.state.phase === 'round_over';
    if (midMatch && other) {
      this.paused = true;
      this.pausedTicks = 0;
    }
    if (!this.hasHumans()) this.emptySince = Date.now();
  }

  hasHumans(): boolean {
    return this.conns.some((c, i) => c !== null && !this.isBot[i]);
  }

  handleMessage(id: PlayerId, msg: ClientMsg): void {
    if (msg.t === 'input') {
      const q = this.queues[id];
      for (const cmd of msg.inputs) {
        if (cmd.seq > this.lastReceivedSeq[id]) {
          q.push(cmd);
          this.lastReceivedSeq[id] = cmd.seq;
        }
      }
    } else if (msg.t === 'rematch') {
      if (this.state.phase !== 'match_over') return;
      this.rematchVotes[id] = true;
      const otherId = id === 0 ? 1 : 0;
      if (this.rematchVotes[otherId] || this.isBot[otherId]) {
        this.state = createInitialState();
        beginCountdown(this.state);
        this.rematchVotes = [false, false];
        this.queues = [[], []];
        this.lastConsumed = [nullInput(), nullInput()];
      }
    }
  }

  /** One deterministic simulation step. The real-time loop and tests both call this. */
  tick(): void {
    if (this.paused) {
      this.pausedTicks += 1;
      if (this.pausedTicks >= FORFEIT_TICKS) this.forfeit();
      return;
    }
    const inputs: TickInputs = [null, null];
    for (const id of [0, 1] as const) {
      const q = this.queues[id];
      while (q.length > INPUT_QUEUE_CAP) q.shift();
      const cmd = q.shift() ?? this.lastConsumed[id];
      this.lastConsumed[id] = cmd;
      if (cmd.seq > this.lastProcessedSeq[id]) this.lastProcessedSeq[id] = cmd.seq;
      inputs[id] = cmd;
    }
    const prevPhase = this.state.phase;
    this.state = step(this.state, inputs);
    if (this.state.phase !== prevPhase) {
      if (this.state.phase === 'round_over') {
        this.broadcast({ t: 'round_over', roundWins: this.state.roundWins });
      } else if (this.state.phase === 'match_over' && this.state.winner !== null) {
        this.broadcast({ t: 'match_over', winner: this.state.winner });
      }
    }
    if (this.state.tick % SNAPSHOT_EVERY === 0) {
      this.broadcast({
        t: 'snapshot',
        serverTick: this.state.tick,
        lastProcessedSeq: [this.lastProcessedSeq[0], this.lastProcessedSeq[1]],
        state: cloneState(this.state),
      });
    }
  }

  start(): void {
    if (this.timer) return;
    this.lastTime = performance.now();
    this.acc = 0;
    this.timer = setInterval(() => this.pump(), TICK_MS / 2);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  broadcast(msg: ServerMsg): void {
    for (const c of this.conns) c?.send(msg);
  }

  lastProcessedSeqFor(id: PlayerId): number {
    return this.lastProcessedSeq[id];
  }

  /** True while a mid-match disconnect has reserved a slot for that player's rejoin token. */
  get reservedForRejoin(): boolean {
    return this.paused && (this.state.phase === 'playing' || this.state.phase === 'round_over');
  }

  rejoin(token: string, conn: PlayerConn): PlayerId | null {
    const idx = this.tokens.indexOf(token);
    if (idx === -1) return null;
    const id = idx as PlayerId;
    if (this.conns[id] !== null) return null;
    this.conns[id] = conn;
    // Drop anything queued before the disconnect: those inputs are stale and
    // would otherwise replay as a few ticks of ghost movement on resume.
    this.queues[id] = [];
    // Also reset the last-consumed fallback: on starvation tick() reuses it,
    // so a held-movement input at disconnect time would otherwise keep
    // replaying indefinitely until the rejoined client's first fresh input.
    this.lastConsumed[id] = nullInput();
    this.emptySince = null;
    this.paused = false;
    this.pausedTicks = 0;
    conn.send({ t: 'rejoined', playerId: id, state: cloneState(this.state) });
    const other = this.conns[id === 0 ? 1 : 0];
    if (other) other.send({ t: 'opponent_joined' });
    return id;
  }

  private forfeit(): void {
    this.paused = false;
    const remaining = this.conns[0] !== null ? 0 : this.conns[1] !== null ? 1 : null;
    this.state.phase = 'match_over';
    this.state.winner = remaining;
    if (remaining !== null) this.broadcast({ t: 'match_over', winner: remaining });
  }

  protected maybeStart(): void {
    if (this.conns[0] && this.conns[1] && this.state.phase === 'waiting') {
      beginCountdown(this.state);
    }
  }

  private pump(): void {
    const now = performance.now();
    this.acc += now - this.lastTime;
    this.lastTime = now;
    let ticks = 0;
    while (this.acc >= TICK_MS && ticks < MAX_CATCHUP_TICKS) {
      this.tick();
      this.acc -= TICK_MS;
      ticks += 1;
    }
    if (this.acc >= TICK_MS) this.acc = 0; // overran the cap: drop lost time, no death spiral
  }
}
