import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { loadConfig } from './config';

describe('Configuration', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    // Reset to known state
    process.env = {
      ...originalEnv,
      DATABASE_URL: 'postgres://test:test@localhost:5432/test',
      JWT_SECRET: 'test-jwt-secret-for-config-tests',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('loadConfig', () => {
    it('loads config with defaults', () => {
      delete process.env.NODE_ENV; // Clear NODE_ENV to test default
      const config = loadConfig();

      expect(config.port).toBe(3000);
      expect(config.host).toBe('0.0.0.0');
      expect(config.nodeEnv).toBe('development');
    });

    it('respects PORT environment variable', () => {
      process.env.PORT = '8080';
      const config = loadConfig();
      expect(config.port).toBe(8080);
    });

    it('throws on missing DATABASE_URL', () => {
      delete process.env.DATABASE_URL;
      expect(() => loadConfig()).toThrow('Missing required environment variable: DATABASE_URL');
    });

    it('throws on missing JWT_SECRET', () => {
      delete process.env.JWT_SECRET;
      expect(() => loadConfig()).toThrow('Missing required environment variable: JWT_SECRET');
    });

    it('throws on invalid PORT', () => {
      process.env.PORT = '99999';
      expect(() => loadConfig()).toThrow('Invalid PORT');
    });

    it('throws on non-postgres DATABASE_URL', () => {
      process.env.DATABASE_URL = 'mysql://localhost/db';
      expect(() => loadConfig()).toThrow('must be a PostgreSQL connection string');
    });

    it('parses NODE_ENV correctly', () => {
      process.env.NODE_ENV = 'production';
      expect(loadConfig().nodeEnv).toBe('production');

      process.env.NODE_ENV = 'test';
      expect(loadConfig().nodeEnv).toBe('test');

      process.env.NODE_ENV = 'anything-else';
      expect(loadConfig().nodeEnv).toBe('development');
    });

    it('accepts postgresql:// prefix', () => {
      process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
      expect(() => loadConfig()).not.toThrow();
    });
  });
});
