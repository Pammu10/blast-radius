import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LagShim } from './net';

describe('LagShim', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('passes through synchronously when disabled', () => {
    const shim = new LagShim();
    const got: string[] = [];
    const send = shim.wrap<string>((s) => got.push(s));
    send('a');
    expect(got).toEqual(['a']);
  });

  it('delays delivery by delayMs', () => {
    const shim = new LagShim();
    shim.settings.delayMs = 100;
    const got: string[] = [];
    const send = shim.wrap<string>((s) => got.push(s));
    send('a');
    expect(got).toEqual([]);
    vi.advanceTimersByTime(99);
    expect(got).toEqual([]);
    vi.advanceTimersByTime(2);
    expect(got).toEqual(['a']);
  });

  it('never reorders even with jitter', () => {
    const shim = new LagShim();
    shim.settings.delayMs = 50;
    shim.settings.jitterMs = 100;
    const got: string[] = [];
    const send = shim.wrap<string>((s) => got.push(s));
    for (let i = 0; i < 50; i++) send(String(i));
    vi.advanceTimersByTime(1000);
    expect(got).toEqual(Array.from({ length: 50 }, (_, i) => String(i)));
  });

  it('drops everything at loss=1', () => {
    const shim = new LagShim();
    shim.settings.loss = 1;
    shim.settings.delayMs = 10;
    const got: string[] = [];
    const send = shim.wrap<string>((s) => got.push(s));
    send('a');
    vi.advanceTimersByTime(100);
    expect(got).toEqual([]);
  });
});
