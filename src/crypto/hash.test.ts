import { describe, it, expect } from 'vitest';
import { hashBody, canonicalJson } from './hash';

describe('hashBody', () => {
  it('hashes a JSON body', () => {
    const body = '{"message":"Hello"}';
    const hash = hashBody(body);

    // SHA-256 produces 64 hex characters
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[a-f0-9]+$/);
  });

  it('produces consistent hashes for same input', () => {
    const body = '{"message":"Hello"}';
    expect(hashBody(body)).toBe(hashBody(body));
  });

  it('produces different hashes for different inputs', () => {
    const hash1 = hashBody('{"message":"Hello"}');
    const hash2 = hashBody('{"message":"World"}');
    expect(hash1).not.toBe(hash2);
  });

  it('handles null body', () => {
    const hash = hashBody(null);
    expect(hash).toHaveLength(64);
    // Should equal hash of empty string
    expect(hash).toBe(hashBody(''));
  });

  it('handles empty string body', () => {
    const hash = hashBody('');
    expect(hash).toHaveLength(64);
  });

  it('handles unicode content', () => {
    const body = '{"message":"Hello, 世界! 🌍"}';
    const hash = hashBody(body);
    expect(hash).toHaveLength(64);
  });

  it('handles large bodies', () => {
    const body = JSON.stringify({ data: 'x'.repeat(100000) });
    const hash = hashBody(body);
    expect(hash).toHaveLength(64);
  });
});

describe('canonicalJson', () => {
  it('sorts object keys alphabetically', () => {
    const obj = { c: 3, a: 1, b: 2 };
    expect(canonicalJson(obj)).toBe('{"a":1,"b":2,"c":3}');
  });

  it('produces consistent output regardless of key order', () => {
    const obj1 = { b: 1, a: 2 };
    const obj2 = { a: 2, b: 1 };
    expect(canonicalJson(obj1)).toBe(canonicalJson(obj2));
  });

  it('handles nested objects', () => {
    const obj = { z: { b: 1, a: 2 }, a: 1 };
    expect(canonicalJson(obj)).toBe('{"a":1,"z":{"a":2,"b":1}}');
  });

  it('preserves array order', () => {
    const obj = { arr: [3, 1, 2] };
    expect(canonicalJson(obj)).toBe('{"arr":[3,1,2]}');
  });

  it('handles null values', () => {
    const obj = { a: null, b: 1 };
    expect(canonicalJson(obj)).toBe('{"a":null,"b":1}');
  });

  it('handles primitive values', () => {
    expect(canonicalJson('string')).toBe('"string"');
    expect(canonicalJson(42)).toBe('42');
    expect(canonicalJson(true)).toBe('true');
    expect(canonicalJson(null)).toBe('null');
  });

  it('produces no whitespace', () => {
    const obj = { a: 1, b: { c: 2 } };
    const json = canonicalJson(obj);
    expect(json).not.toContain(' ');
    expect(json).not.toContain('\n');
    expect(json).not.toContain('\t');
  });
});
