import { test, expect } from 'vitest';
import { createLoginLimiter, MAX_LOGIN_FAILURES, LOGIN_WINDOW_MS } from './login-limiter.js';

const MINUTE_MS = 60_000;

function fakeClock(start = 1_000_000) {
  let t = start;
  return {
    now: () => t,
    advance(ms: number) {
      t += ms;
    },
  };
}

test('a client with no failures may try now', () => {
  const limiter = createLoginLimiter({ now: fakeClock().now });
  expect(limiter.retryAfterMs('1.2.3.4')).toBe(0);
});

test('a client may keep trying until it reaches the limit', () => {
  const clock = fakeClock();
  const limiter = createLoginLimiter({ now: clock.now });

  for (let i = 0; i < MAX_LOGIN_FAILURES - 1; i++) {
    limiter.recordFailure('1.2.3.4');
  }

  expect(limiter.retryAfterMs('1.2.3.4')).toBe(0);
  limiter.recordFailure('1.2.3.4');
  expect(limiter.retryAfterMs('1.2.3.4')).toBe(LOGIN_WINDOW_MS);
});

test('the wait shrinks as time passes and ends when the window ends', () => {
  const clock = fakeClock();
  const limiter = createLoginLimiter({ maxFailures: 2, windowMs: 10 * MINUTE_MS, now: clock.now });
  limiter.recordFailure('a');
  limiter.recordFailure('a');
  clock.advance(4 * MINUTE_MS);
  expect(limiter.retryAfterMs('a')).toBe(6 * MINUTE_MS);
  clock.advance(6 * MINUTE_MS);
  expect(limiter.retryAfterMs('a')).toBe(0);
});

test('failures older than the window do not count', () => {
  const clock = fakeClock();
  const limiter = createLoginLimiter({ maxFailures: 2, windowMs: 10 * MINUTE_MS, now: clock.now });
  limiter.recordFailure('a');
  clock.advance(10 * MINUTE_MS);
  limiter.recordFailure('a');
  expect(limiter.retryAfterMs('a')).toBe(0);
});

test('a login that works clears the failures', () => {
  const limiter = createLoginLimiter({ maxFailures: 2, now: fakeClock().now });
  limiter.recordFailure('a');
  limiter.recordFailure('a');
  limiter.clear('a');
  expect(limiter.retryAfterMs('a')).toBe(0);
  expect(limiter.size).toBe(0);
});

test('clients are counted separately', () => {
  const limiter = createLoginLimiter({ maxFailures: 1, now: fakeClock().now });
  limiter.recordFailure('a');
  expect(limiter.retryAfterMs('a')).toBeGreaterThan(0);
  expect(limiter.retryAfterMs('b')).toBe(0);
});

test('idle clients are forgotten after the window', () => {
  const clock = fakeClock();
  const limiter = createLoginLimiter({ windowMs: 10 * MINUTE_MS, now: clock.now });
  limiter.recordFailure('a');
  limiter.recordFailure('b');
  expect(limiter.size).toBe(2);
  clock.advance(11 * MINUTE_MS);
  limiter.retryAfterMs('c');
  expect(limiter.size).toBe(0);
});
