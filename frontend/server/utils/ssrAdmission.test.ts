import { describe, expect, test } from 'vitest';
import { createAdmissionGate, resolveBotAdmissionCap } from './ssrAdmission';

describe('createAdmissionGate', () => {
  test('hands out exactly `max` slots and refuses the next', () => {
    const gate = createAdmissionGate(2);
    expect(gate.tryAcquire()).not.toBeNull();
    expect(gate.tryAcquire()).not.toBeNull();
    expect(gate.tryAcquire()).toBeNull();
    expect(gate.inFlight()).toBe(2);
  });

  test('a released slot can be acquired again', () => {
    const gate = createAdmissionGate(1);
    const release = gate.tryAcquire();
    expect(gate.tryAcquire()).toBeNull();
    release?.();
    expect(gate.inFlight()).toBe(0);
    expect(gate.tryAcquire()).not.toBeNull();
  });

  test('releasing twice gives back one slot, not two', () => {
    // `finish` and `close` both fire on a clean response, so the middleware
    // calls release twice for every request that completes normally.
    const gate = createAdmissionGate(1);
    const release = gate.tryAcquire();
    release?.();
    release?.();
    expect(gate.inFlight()).toBe(0);
    expect(gate.tryAcquire()).not.toBeNull();
    expect(gate.tryAcquire()).toBeNull();
  });

  test('a refusal does not consume a slot', () => {
    const gate = createAdmissionGate(1);
    const release = gate.tryAcquire();
    gate.tryAcquire();
    gate.tryAcquire();
    release?.();
    expect(gate.inFlight()).toBe(0);
  });

  test('caps bot lane inside max while keeping priority slots available', () => {
    const gate = createAdmissionGate(4, 2);
    const b1 = gate.tryAcquire('bot');
    const b2 = gate.tryAcquire('bot');
    expect(b1).not.toBeNull();
    expect(b2).not.toBeNull();
    expect(gate.botInFlight()).toBe(2);

    // Third bot is refused even though total slots remain open for humans.
    expect(gate.tryAcquire('bot')).toBeNull();

    // Priority lane still acquires the remaining two slots.
    const p1 = gate.tryAcquire('priority');
    const p2 = gate.tryAcquire('priority');
    expect(p1).not.toBeNull();
    expect(p2).not.toBeNull();
    expect(gate.inFlight()).toBe(4);
    expect(gate.tryAcquire('priority')).toBeNull();

    // Releasing a bot slot lets another bot in once total capacity is free.
    b1?.();
    b1?.();
    expect(gate.botInFlight()).toBe(1);
    expect(gate.inFlight()).toBe(3);
    const b3 = gate.tryAcquire('bot');
    expect(b3).not.toBeNull();

    b2?.();
    b3?.();
    p1?.();
    p2?.();
    expect(gate.inFlight()).toBe(0);
    expect(gate.botInFlight()).toBe(0);
  });

  test.each([0, -1, 1.5, Number.NaN])('rejects a capacity of %s', (max) => {
    expect(() => createAdmissionGate(max)).toThrow(RangeError);
  });

  test.each([0, -1, 5, 1.5])('rejects an invalid bot cap of %s for max=4', (botMax) => {
    expect(() => createAdmissionGate(4, botMax)).toThrow(RangeError);
  });
});

describe('resolveBotAdmissionCap', () => {
  test('defaults to 3 for standard 8-slot workers and scales down for smaller caps', () => {
    expect(resolveBotAdmissionCap(8)).toBe(3);
    expect(resolveBotAdmissionCap(4)).toBe(2);
    expect(resolveBotAdmissionCap(2)).toBe(1);
    expect(resolveBotAdmissionCap(1)).toBe(1);
  });

  test('clamps explicit configuration to [1, max]', () => {
    expect(resolveBotAdmissionCap(8, 2)).toBe(2);
    expect(resolveBotAdmissionCap(4, 10)).toBe(4);
  });
});
