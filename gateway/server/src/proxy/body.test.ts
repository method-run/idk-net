import { test, expect } from 'vitest';
import { Readable } from 'node:stream';
import { _test } from './body.js';

const { collectBody } = _test;

test('collectBody reads stream into string', async () => {
  const stream = Readable.from([Buffer.from('hello '), Buffer.from('world')]);
  const result = await collectBody(stream);
  expect(result).toBe('hello world');
});

test('collectBody returns empty string for empty stream', async () => {
  const stream = Readable.from([]);
  const result = await collectBody(stream);
  expect(result).toBe('');
});

test('collectBody throws when body exceeds max size', async () => {
  const bigChunk = Buffer.alloc(2 * 1024 * 1024); // 2MB
  const stream = Readable.from([bigChunk]);
  await expect(collectBody(stream)).rejects.toThrow('Body too large');
});

test('collectBody respects custom max size', async () => {
  const chunk = Buffer.alloc(100);
  const stream = Readable.from([chunk]);
  await expect(collectBody(stream, 50)).rejects.toThrow('Body too large');
});

test('collectBody allows body under max size', async () => {
  const chunk = Buffer.from('small');
  const stream = Readable.from([chunk]);
  const result = await collectBody(stream, 1024);
  expect(result).toBe('small');
});
