import { test, expect } from 'vitest';
import { Readable } from 'node:stream';
import { collectBodyBytes, collectBodyText } from './body.js';

const ONE_KB = 1024;

test('collectBodyText reads stream into string', async () => {
  const stream = Readable.from([Buffer.from('hello '), Buffer.from('world')]);
  const result = await collectBodyText(stream, ONE_KB);
  expect(result).toBe('hello world');
});

test('collectBodyText returns empty string for empty stream', async () => {
  const stream = Readable.from([]);
  const result = await collectBodyText(stream, ONE_KB);
  expect(result).toBe('');
});

test('collectBodyText throws when body exceeds max size', async () => {
  const chunk = Buffer.alloc(100);
  const stream = Readable.from([chunk]);
  await expect(collectBodyText(stream, 50)).rejects.toThrow('Body too large');
});

test('collectBodyText allows body under max size', async () => {
  const chunk = Buffer.from('small');
  const stream = Readable.from([chunk]);
  const result = await collectBodyText(stream, ONE_KB);
  expect(result).toBe('small');
});

test('collectBodyBytes keeps bytes that are not valid UTF-8', async () => {
  const bytes = Buffer.from([0x7b, 0xff, 0xfe, 0x80, 0x7d]);
  const result = await collectBodyBytes(Readable.from([bytes]), ONE_KB);
  expect(result.equals(bytes)).toBe(true);
});

test('collectBodyBytes throws when body exceeds max size', async () => {
  const stream = Readable.from([Buffer.alloc(100)]);
  await expect(collectBodyBytes(stream, 50)).rejects.toThrow('Body too large');
});
