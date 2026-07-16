import type { InputCommand } from './input';
import type { GameState, PlayerId } from './state';

export type ClientMsg =
  | { t: 'create_room'; vsBot: boolean }
  | { t: 'join_room'; code: string }
  | { t: 'rejoin'; code: string; token: string }
  | { t: 'input'; inputs: InputCommand[] }
  | { t: 'rematch' };

export type ServerMsg =
  | { t: 'room_created'; code: string; playerId: PlayerId; token: string }
  | { t: 'joined'; code: string; playerId: PlayerId; token: string }
  | { t: 'opponent_joined' }
  | { t: 'opponent_left' }
  | { t: 'rejoined'; playerId: PlayerId; state: GameState }
  | { t: 'snapshot'; serverTick: number; lastProcessedSeq: [number, number]; state: GameState }
  | { t: 'round_over'; roundWins: [number, number] }
  | { t: 'match_over'; winner: PlayerId }
  | { t: 'error'; message: string };

const MAX_INPUTS_PER_MSG = 5;
const MAX_CODE_LEN = 32;
const MAX_TOKEN_LEN = 64;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function parseInputCommand(v: unknown): InputCommand | null {
  if (!isRecord(v)) return null;
  const { seq, tick, buttons, aimAngle, fire } = v;
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) return null;
  if (typeof tick !== 'number' || !Number.isInteger(tick) || tick < 0) return null;
  if (typeof aimAngle !== 'number' || !Number.isFinite(aimAngle)) return null;
  if (!isRecord(buttons)) return null;
  return {
    seq,
    tick,
    aimAngle: Math.atan2(Math.sin(aimAngle), Math.cos(aimAngle)),
    fire: fire === true,
    buttons: {
      up: buttons.up === true,
      down: buttons.down === true,
      left: buttons.left === true,
      right: buttons.right === true,
    },
  };
}

export function parseClientMsg(raw: string): ClientMsg | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(v)) return null;
  switch (v.t) {
    case 'create_room':
      return { t: 'create_room', vsBot: v.vsBot === true };
    case 'join_room':
      if (typeof v.code !== 'string' || v.code.length === 0 || v.code.length > MAX_CODE_LEN) return null;
      return { t: 'join_room', code: v.code.toUpperCase() };
    case 'rejoin':
      if (typeof v.code !== 'string' || v.code.length === 0 || v.code.length > MAX_CODE_LEN) return null;
      if (typeof v.token !== 'string' || v.token.length === 0 || v.token.length > MAX_TOKEN_LEN) return null;
      return { t: 'rejoin', code: v.code.toUpperCase(), token: v.token };
    case 'input': {
      if (!Array.isArray(v.inputs) || v.inputs.length === 0 || v.inputs.length > MAX_INPUTS_PER_MSG) return null;
      const inputs: InputCommand[] = [];
      for (const item of v.inputs) {
        const cmd = parseInputCommand(item);
        if (!cmd) return null;
        inputs.push(cmd);
      }
      return { t: 'input', inputs };
    }
    case 'rematch':
      return { t: 'rematch' };
    default:
      return null;
  }
}
