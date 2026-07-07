import { test, expect, vi, afterEach } from 'vitest';
import { createReplayGuard } from './replay-guard.js';

afterEach(() => {
  vi.useRealTimers();
});

test('reserve() succeeds for an unseen signature', () => {
  const guard = createReplayGuard();
  expect(guard.reserve('12345:sig-aaa')).toBe(true);
});

test('reserve() rejects a second claim of the same signature (replay)', () => {
  const guard = createReplayGuard();
  expect(guard.reserve('12345:sig-aaa')).toBe(true);
  expect(guard.reserve('12345:sig-aaa')).toBe(false);
});

test('reserve() treats different signatures independently', () => {
  const guard = createReplayGuard();
  expect(guard.reserve('12345:sig-aaa')).toBe(true);
  expect(guard.reserve('12345:sig-bbb')).toBe(true);
});

test('remove() rolls back a reservation so the signature can be reserved again', () => {
  // Mirrors the verifySignature failure path: reserve before the async verify,
  // remove on failure so an invalid signature does not linger and block a retry.
  const guard = createReplayGuard();
  expect(guard.reserve('12345:sig-aaa')).toBe(true);
  guard.remove('12345:sig-aaa');
  expect(guard.reserve('12345:sig-aaa')).toBe(true);
});

test('cache tracks size', () => {
  const guard = createReplayGuard();
  expect(guard.size).toBe(0);
  guard.reserve('12345:sig-aaa');
  expect(guard.size).toBe(1);
  guard.reserve('12345:sig-bbb');
  expect(guard.size).toBe(2);
});

test('evicts entries after the window expires, allowing a fresh reservation', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));
  const guard = createReplayGuard(300_000);
  expect(guard.reserve('sig-a')).toBe(true);
  expect(guard.size).toBe(1);

  // Advance past window + eviction interval; the stale entry is swept and the same
  // signature can be reserved again (its timestamp would be outside the window anyway).
  vi.advanceTimersByTime(300_000 + 60_000 + 1);
  expect(guard.reserve('sig-a')).toBe(true);
  expect(guard.size).toBe(1);
});
