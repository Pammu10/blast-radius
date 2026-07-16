import {
  hasLineOfSight, type GameState, type InputCommand, type PlayerId, type ServerMsg,
} from '@blast/shared';
import type { PlayerConn, Room } from './room';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEEK_DIST = 450;
const FLEE_DIST = 250;
const AIM_NOISE = 0.25;

export class Bot implements PlayerConn {
  private seq = 0;
  private strafeDir = 1;
  private rand: () => number;

  constructor(private room: Room, private id: PlayerId, seed = 42) {
    this.rand = mulberry32(seed);
  }

  send(msg: ServerMsg): void {
    if (msg.t !== 'snapshot') return;
    if (msg.state.phase !== 'playing') return;
    const cmd = this.think(msg.state);
    this.room.handleMessage(this.id, { t: 'input', inputs: [cmd] });
  }

  think(state: GameState): InputCommand {
    const me = state.players[this.id];
    const foe = state.players[this.id === 0 ? 1 : 0];
    const dx = foe.pos.x - me.pos.x;
    const dy = foe.pos.y - me.pos.y;
    const dist = Math.max(1, Math.hypot(dx, dy));
    const nx = dx / dist;
    const ny = dy / dist;

    const rawAim = Math.atan2(dy, dx) + (this.rand() - 0.5) * AIM_NOISE;
    if (this.rand() < 0.03) this.strafeDir *= -1;

    let mx = -ny * this.strafeDir;
    let my = nx * this.strafeDir;
    if (dist > SEEK_DIST) { mx += nx; my += ny; }
    else if (dist < FLEE_DIST) { mx -= nx; my -= ny; }

    const los = hasLineOfSight(me.pos, foe.pos);
    this.seq += 1;
    return {
      seq: this.seq,
      tick: state.tick,
      buttons: { up: my < -0.3, down: my > 0.3, left: mx < -0.3, right: mx > 0.3 },
      aimAngle: Math.atan2(Math.sin(rawAim), Math.cos(rawAim)),
      fire: los && foe.alive && this.rand() < 0.5,
    };
  }
}
