import { expect, test } from 'vitest';
import { createEgressLimits } from './egress-limits.js';

function clock(start = 1_000_000) {
  let at = start;
  return { now: () => at, move: (ms: number) => (at += ms) };
}

test('an app may send its calls in a minute, then waits until the minute ends', () => {
  const time = clock();
  const limits = createEgressLimits({ callsPerMinute: 3, now: time.now });

  expect([limits.waitBeforeCall('social'), limits.waitBeforeCall('social'), limits.waitBeforeCall('social')]).toEqual([
    0, 0, 0,
  ]);
  time.move(20_000);
  expect(limits.waitBeforeCall('social')).toBe(40_000);

  time.move(40_000);
  expect(limits.waitBeforeCall('social')).toBe(0);
});

test('each app has its own count, so one busy app does not stop another', () => {
  const limits = createEgressLimits({ callsPerMinute: 1, now: clock().now });

  expect(limits.waitBeforeCall('social')).toBe(0);
  expect(limits.waitBeforeCall('social')).toBeGreaterThan(0);
  expect(limits.waitBeforeCall('photos')).toBe(0);
});

test('only so many calls to one friend run at once, and an ended call frees a place', () => {
  const limits = createEgressLimits({ friendCallsAtOnce: 2 });
  const first = limits.tryStartCall('bbbb2222')!;
  const second = limits.tryStartCall('bbbb2222')!;

  expect(limits.tryStartCall('bbbb2222')).toBeNull();
  expect(limits.tryStartCall('cccc3333')).not.toBeNull();

  first();
  first(); // ending twice frees one place, not two
  expect(limits.tryStartCall('bbbb2222')).not.toBeNull();
  expect(limits.tryStartCall('bbbb2222')).toBeNull();

  second();
  expect(limits.tryStartCall('bbbb2222')).not.toBeNull();
});

test('only so many calls run at once through the whole door, to any friends', () => {
  const limits = createEgressLimits({ friendCallsAtOnce: 5, doorCallsAtOnce: 2 });
  const first = limits.tryStartCall('bbbb2222')!;

  expect(limits.tryStartCall('cccc3333')).not.toBeNull();
  expect(limits.tryStartCall('dddd4444')).toBeNull();

  first();
  expect(limits.tryStartCall('dddd4444')).not.toBeNull();
});

test('a clock that steps back starts a new minute, so the wait never grows past a minute', () => {
  const time = clock();
  const limits = createEgressLimits({ callsPerMinute: 1, now: time.now });

  expect(limits.waitBeforeCall('social')).toBe(0);
  time.move(-3_600_000);
  expect(limits.waitBeforeCall('social')).toBe(0);
  expect(limits.waitBeforeCall('social')).toBe(60_000);
});
