import { describe, it, expect } from 'vitest';
import { greet } from '@/utils/greeting';
import { VERSION } from './version';

describe('Vitest Setup', () => {
  it('should run tests', () => {
    expect(1 + 1).toBe(2);
  });

  it('should support async tests', async () => {
    const result = await Promise.resolve('async works');
    expect(result).toBe('async works');
  });

  it('should resolve path aliases', () => {
    expect(greet('Test')).toBe('Hello, Test!');
  });

  it('should export VERSION', () => {
    expect(VERSION).toBe('0.0.1');
  });
});
