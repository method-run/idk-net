import { test, expect } from 'vitest';
import { parseCodeText, shareMessage } from './code-text.ts';

const CODE = `IDK4:${'a'.repeat(64)};https://203.0.113.9:8443;Bob%20B`;

test('reads the code text, and decodes the nickname', () => {
  expect(parseCodeText(CODE)).toEqual({
    text: CODE,
    nodeCode: 'a'.repeat(64),
    address: 'https://203.0.113.9:8443',
    nickname: 'Bob B',
  });
});

test('finds the code inside a shared message', () => {
  expect(parseCodeText(`${shareMessage(CODE)}\nsee you`)?.text).toBe(CODE);
});

test('gives null for text with no code', () => {
  expect(parseCodeText('{"version":3}')).toBeNull();
  expect(parseCodeText(`IDK4:${'a'.repeat(10)};https://x;n`)).toBeNull();
});
