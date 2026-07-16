import { describe, expect, it } from 'vitest';
import { parseClientMsg } from './protocol';
import { nullInput } from './input';

const validInput = { ...nullInput(), seq: 1, tick: 1 };

describe('parseClientMsg', () => {
  it('rejects garbage', () => {
    expect(parseClientMsg('not json')).toBeNull();
    expect(parseClientMsg('42')).toBeNull();
    expect(parseClientMsg('{"t":"nope"}')).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'input' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'input', inputs: [] }))).toBeNull();
  });

  it('parses create/join/rejoin/rematch and uppercases codes', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'create_room', vsBot: true })))
      .toEqual({ t: 'create_room', vsBot: true });
    expect(parseClientMsg(JSON.stringify({ t: 'create_room' })))
      .toEqual({ t: 'create_room', vsBot: false });
    expect(parseClientMsg(JSON.stringify({ t: 'join_room', code: 'tiger-mango' })))
      .toEqual({ t: 'join_room', code: 'TIGER-MANGO' });
    expect(parseClientMsg(JSON.stringify({ t: 'rejoin', code: 'a-b', token: 'tok' })))
      .toEqual({ t: 'rejoin', code: 'A-B', token: 'tok' });
    expect(parseClientMsg(JSON.stringify({ t: 'rematch' }))).toEqual({ t: 'rematch' });
  });

  it('parses a valid input bundle', () => {
    const msg = parseClientMsg(JSON.stringify({ t: 'input', inputs: [validInput] }));
    expect(msg).toEqual({ t: 'input', inputs: [validInput] });
  });

  it('rejects oversized bundles and invalid commands', () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ ...validInput, seq: i + 1 }));
    expect(parseClientMsg(JSON.stringify({ t: 'input', inputs: six }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'input', inputs: [{ ...validInput, seq: -1 }] }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'input', inputs: [{ ...validInput, seq: 1.5 }] }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'input', inputs: [{ ...validInput, aimAngle: 'x' }] }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'input', inputs: [{ ...validInput, aimAngle: Infinity }] }))).toBeNull();
  });

  it('normalizes aim angle and coerces non-boolean flags', () => {
    const msg = parseClientMsg(JSON.stringify({
      t: 'input',
      inputs: [{ ...validInput, aimAngle: Math.PI * 5, fire: 'yes', buttons: { up: 1, down: false, left: false, right: false } }],
    }));
    expect(msg?.t).toBe('input');
    if (msg?.t !== 'input') return;
    // atan2 normalization may land on +PI or -PI; both are correct.
    expect(Math.abs(msg.inputs[0].aimAngle)).toBeCloseTo(Math.PI, 5);
    expect(msg.inputs[0].fire).toBe(false);
    expect(msg.inputs[0].buttons.up).toBe(false);
  });
});
