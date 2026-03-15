import { test, expect, vi, afterEach } from 'vitest';

afterEach(() => {
  vi.useRealTimers();
});
import { createReplayGuard } from './replay-guard.js';

test('first signature is not a duplicate', () => {
  const guard = createReplayGuard();
  expect(guard.isDuplicate('12345:sig-aaa')).toBe(false);
});

test('recorded signature is detected as duplicate', () => {
  const guard = createReplayGuard();
  guard.record('12345:sig-aaa');
  expect(guard.isDuplicate('12345:sig-aaa')).toBe(true);
});

test('different signatures are not duplicates of each other', () => {
  const guard = createReplayGuard();
  guard.record('12345:sig-aaa');
  expect(guard.isDuplicate('12345:sig-bbb')).toBe(false);
});

test('cache tracks size', () => {
  const guard = createReplayGuard();
  expect(guard.size).toBe(0);
  guard.record('12345:sig-aaa');
  expect(guard.size).toBe(1);
  guard.record('12345:sig-bbb');
  expect(guard.size).toBe(2);
});

test('evicts entries after window expires', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));
  const guard = createReplayGuard(300_000);
  guard.record('sig-a');
  expect(guard.size).toBe(1);

  // Advance past window + eviction interval
  vi.advanceTimersByTime(300_000 + 60_000 + 1);
  expect(guard.isDuplicate('sig-a')).toBe(false);
  expect(guard.size).toBe(0);
});
