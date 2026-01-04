import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdir, writeFile, rm } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import {
  loadServiceConfigs,
  isPublicEndpoint,
  findServiceForPath,
  type ServiceConfig,
} from './service-config';

describe('service-config', () => {
  let testDir: string;

  beforeEach(async () => {
    testDir = join(tmpdir(), `idk-net-test-${Date.now()}`);
    await mkdir(join(testDir, 'services'), { recursive: true });
  });

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true });
  });

  describe('loadServiceConfigs', () => {
    it('returns empty array when no services directory exists', async () => {
      const emptyDir = join(tmpdir(), `idk-net-empty-${Date.now()}`);
      const configs = await loadServiceConfigs(emptyDir);
      expect(configs).toEqual([]);
    });

    it('loads a valid service config', async () => {
      const serviceDir = join(testDir, 'services', 'hello-world');
      await mkdir(serviceDir, { recursive: true });
      await writeFile(
        join(serviceDir, 'config.yaml'),
        `
name: hello-world
description: Test service
routing:
  path_prefix: /hello-world
  internal_url: http://localhost:3001
  auth_required: true
  public_endpoints:
    - GET /hello-world/health
`
      );

      const configs = await loadServiceConfigs(testDir);

      expect(configs).toHaveLength(1);
      expect(configs[0]).toEqual({
        name: 'hello-world',
        description: 'Test service',
        routing: {
          pathPrefix: '/hello-world',
          internalUrl: 'http://localhost:3001',
          authRequired: true,
          publicEndpoints: ['GET /hello-world/health'],
        },
      });
    });

    it('uses directory name when name is not specified', async () => {
      const serviceDir = join(testDir, 'services', 'my-service');
      await mkdir(serviceDir, { recursive: true });
      await writeFile(
        join(serviceDir, 'config.yaml'),
        `
routing:
  path_prefix: /my-service
  internal_url: http://localhost:3002
`
      );

      const configs = await loadServiceConfigs(testDir);

      expect(configs[0].name).toBe('my-service');
    });

    it('defaults auth_required to true', async () => {
      const serviceDir = join(testDir, 'services', 'test');
      await mkdir(serviceDir, { recursive: true });
      await writeFile(
        join(serviceDir, 'config.yaml'),
        `
routing:
  path_prefix: /test
  internal_url: http://localhost:3003
`
      );

      const configs = await loadServiceConfigs(testDir);

      expect(configs[0].routing.authRequired).toBe(true);
    });

    it('defaults public_endpoints to empty array', async () => {
      const serviceDir = join(testDir, 'services', 'test');
      await mkdir(serviceDir, { recursive: true });
      await writeFile(
        join(serviceDir, 'config.yaml'),
        `
routing:
  path_prefix: /test
  internal_url: http://localhost:3003
`
      );

      const configs = await loadServiceConfigs(testDir);

      expect(configs[0].routing.publicEndpoints).toEqual([]);
    });

    it('throws on missing routing section', async () => {
      const serviceDir = join(testDir, 'services', 'bad');
      await mkdir(serviceDir, { recursive: true });
      await writeFile(join(serviceDir, 'config.yaml'), 'name: bad-service\n');

      await expect(loadServiceConfigs(testDir)).rejects.toThrow(
        'Service "bad-service": missing "routing" section'
      );
    });

    it('throws on missing path_prefix', async () => {
      const serviceDir = join(testDir, 'services', 'bad');
      await mkdir(serviceDir, { recursive: true });
      await writeFile(
        join(serviceDir, 'config.yaml'),
        `
routing:
  internal_url: http://localhost:3000
`
      );

      await expect(loadServiceConfigs(testDir)).rejects.toThrow(
        'missing "routing.path_prefix"'
      );
    });

    it('throws on missing internal_url', async () => {
      const serviceDir = join(testDir, 'services', 'bad');
      await mkdir(serviceDir, { recursive: true });
      await writeFile(
        join(serviceDir, 'config.yaml'),
        `
routing:
  path_prefix: /bad
`
      );

      await expect(loadServiceConfigs(testDir)).rejects.toThrow(
        'missing "routing.internal_url"'
      );
    });

    it('throws on invalid internal_url', async () => {
      const serviceDir = join(testDir, 'services', 'bad');
      await mkdir(serviceDir, { recursive: true });
      await writeFile(
        join(serviceDir, 'config.yaml'),
        `
routing:
  path_prefix: /bad
  internal_url: not-a-url
`
      );

      await expect(loadServiceConfigs(testDir)).rejects.toThrow(
        'invalid "routing.internal_url"'
      );
    });

    it('throws on path_prefix not starting with /', async () => {
      const serviceDir = join(testDir, 'services', 'bad');
      await mkdir(serviceDir, { recursive: true });
      await writeFile(
        join(serviceDir, 'config.yaml'),
        `
routing:
  path_prefix: bad
  internal_url: http://localhost:3000
`
      );

      await expect(loadServiceConfigs(testDir)).rejects.toThrow(
        'must start with /'
      );
    });

    it('skips directories without config.yaml', async () => {
      const serviceDir = join(testDir, 'services', 'no-config');
      await mkdir(serviceDir, { recursive: true });
      // No config.yaml created

      const configs = await loadServiceConfigs(testDir);

      expect(configs).toEqual([]);
    });

    it('loads multiple services', async () => {
      const service1 = join(testDir, 'services', 'one');
      const service2 = join(testDir, 'services', 'two');
      await mkdir(service1, { recursive: true });
      await mkdir(service2, { recursive: true });

      await writeFile(
        join(service1, 'config.yaml'),
        `
routing:
  path_prefix: /one
  internal_url: http://localhost:3001
`
      );
      await writeFile(
        join(service2, 'config.yaml'),
        `
routing:
  path_prefix: /two
  internal_url: http://localhost:3002
`
      );

      const configs = await loadServiceConfigs(testDir);

      expect(configs).toHaveLength(2);
      expect(configs.map((c) => c.name).sort()).toEqual(['one', 'two']);
    });
  });

  describe('isPublicEndpoint', () => {
    const publicEndpoints = [
      'GET /hello-world/health',
      'GET /hello-world/version',
    ];

    it('returns true for exact match', () => {
      expect(isPublicEndpoint('GET', '/hello-world/health', publicEndpoints)).toBe(true);
    });

    it('returns false for non-matching path', () => {
      expect(isPublicEndpoint('GET', '/hello-world/secret', publicEndpoints)).toBe(false);
    });

    it('returns false for non-matching method', () => {
      expect(isPublicEndpoint('POST', '/hello-world/health', publicEndpoints)).toBe(false);
    });

    it('handles case-insensitive method', () => {
      expect(isPublicEndpoint('get', '/hello-world/health', publicEndpoints)).toBe(true);
    });

    it('returns false for empty public endpoints', () => {
      expect(isPublicEndpoint('GET', '/anything', [])).toBe(false);
    });

    it('matches path with query params stripped', () => {
      expect(isPublicEndpoint('GET', '/hello-world/health?foo=bar', publicEndpoints)).toBe(true);
      expect(isPublicEndpoint('GET', '/hello-world/health?a=1&b=2', publicEndpoints)).toBe(true);
    });

    describe('wildcard patterns', () => {
      const wildcardEndpoints = [
        'GET /docs/*',
        'GET /.well-known/**',
        'GET /api/*/health',
      ];

      it('matches single-segment wildcard', () => {
        expect(isPublicEndpoint('GET', '/docs/intro', wildcardEndpoints)).toBe(true);
        expect(isPublicEndpoint('GET', '/docs/api-reference', wildcardEndpoints)).toBe(true);
      });

      it('single * does not match nested paths', () => {
        expect(isPublicEndpoint('GET', '/docs/nested/path', wildcardEndpoints)).toBe(false);
      });

      it('matches globstar for nested paths', () => {
        expect(isPublicEndpoint('GET', '/.well-known/oauth', wildcardEndpoints)).toBe(true);
        expect(isPublicEndpoint('GET', '/.well-known/oauth/authorize', wildcardEndpoints)).toBe(true);
      });

      it('matches wildcard in middle of path', () => {
        expect(isPublicEndpoint('GET', '/api/v1/health', wildcardEndpoints)).toBe(true);
        expect(isPublicEndpoint('GET', '/api/v2/health', wildcardEndpoints)).toBe(true);
      });

      it('respects method with wildcards', () => {
        expect(isPublicEndpoint('POST', '/docs/intro', wildcardEndpoints)).toBe(false);
      });

      it('does not match shorter path than pattern', () => {
        expect(isPublicEndpoint('GET', '/docs', wildcardEndpoints)).toBe(false);
        expect(isPublicEndpoint('GET', '/api/v1', wildcardEndpoints)).toBe(false);
      });
    });
  });

  describe('findServiceForPath', () => {
    const services: ServiceConfig[] = [
      {
        name: 'hello',
        routing: {
          pathPrefix: '/hello',
          internalUrl: 'http://localhost:3001',
          authRequired: true,
          publicEndpoints: [],
        },
      },
      {
        name: 'hello-world',
        routing: {
          pathPrefix: '/hello-world',
          internalUrl: 'http://localhost:3002',
          authRequired: true,
          publicEndpoints: [],
        },
      },
    ];

    it('matches path prefix', () => {
      const service = findServiceForPath('/hello/something', services);
      expect(service?.name).toBe('hello');
    });

    it('matches longer prefix first', () => {
      const service = findServiceForPath('/hello-world/test', services);
      expect(service?.name).toBe('hello-world');
    });

    it('returns null for non-matching path', () => {
      const service = findServiceForPath('/other/path', services);
      expect(service).toBeNull();
    });

    it('matches exact path prefix', () => {
      const service = findServiceForPath('/hello', services);
      expect(service?.name).toBe('hello');
    });
  });
});
