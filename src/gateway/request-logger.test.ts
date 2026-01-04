import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import { requestLogger, logAuthDecision } from './request-logger';

describe('request-logger', () => {
  describe('request ID generation', () => {
    it('generates a unique 16-char hex request ID for each request', async () => {
      const app = Fastify({ logger: false });
      await app.register(requestLogger);

      const capturedIds: string[] = [];

      app.get('/test', async (request) => {
        capturedIds.push(request.requestId);
        return { requestId: request.requestId };
      });

      await app.ready();

      await app.inject({ method: 'GET', url: '/test' });
      await app.inject({ method: 'GET', url: '/test' });
      await app.inject({ method: 'GET', url: '/test' });

      await app.close();

      expect(capturedIds).toHaveLength(3);
      expect(capturedIds[0]).toHaveLength(16); // 8 bytes = 16 hex chars
      expect(new Set(capturedIds).size).toBe(3); // All unique
    });
  });

  describe('request logging', () => {
    let app: FastifyInstance;
    let logCalls: Array<{ level: string; obj: unknown; msg: string }>;

    beforeEach(async () => {
      logCalls = [];

      app = Fastify({ logger: false });
      await app.register(requestLogger);

      // Override logger after registration to capture calls
      app.addHook('onRequest', async (request) => {
        request.log = {
          info: (obj: unknown, msg: string) => logCalls.push({ level: 'info', obj, msg }),
          warn: (obj: unknown, msg: string) => logCalls.push({ level: 'warn', obj, msg }),
          error: (obj: unknown, msg: string) => logCalls.push({ level: 'error', obj, msg }),
          debug: (obj: unknown, msg: string) => logCalls.push({ level: 'debug', obj, msg }),
        } as unknown as typeof request.log;
      });

      app.get('/success', async () => ({ ok: true }));
      app.get('/client-error', async (_req, reply) => reply.status(404).send({ error: 'not found' }));
      app.get('/server-error', async (_req, reply) => reply.status(500).send({ error: 'server error' }));
      app.get('/with-query', async () => ({ ok: true }));

      await app.ready();
    });

    afterEach(async () => {
      await app.close();
    });

    it('logs successful requests at info level', async () => {
      await app.inject({ method: 'GET', url: '/success' });

      const infoLogs = logCalls.filter((l) => l.level === 'info');
      expect(infoLogs).toHaveLength(1);
      expect(infoLogs[0].msg).toBe('request completed');

      const logObj = infoLogs[0].obj as { req: { method: string; path: string; statusCode: number } };
      expect(logObj.req.method).toBe('GET');
      expect(logObj.req.path).toBe('/success');
      expect(logObj.req.statusCode).toBe(200);
    });

    it('logs client errors at warn level', async () => {
      await app.inject({ method: 'GET', url: '/client-error' });

      const warnLogs = logCalls.filter((l) => l.level === 'warn');
      expect(warnLogs).toHaveLength(1);
      expect(warnLogs[0].msg).toBe('request completed with client error');

      const logObj = warnLogs[0].obj as { req: { statusCode: number } };
      expect(logObj.req.statusCode).toBe(404);
    });

    it('logs server errors at error level', async () => {
      await app.inject({ method: 'GET', url: '/server-error' });

      const errorLogs = logCalls.filter((l) => l.level === 'error');
      expect(errorLogs).toHaveLength(1);
      expect(errorLogs[0].msg).toBe('request completed with server error');

      const logObj = errorLogs[0].obj as { req: { statusCode: number } };
      expect(logObj.req.statusCode).toBe(500);
    });

    it('strips query string from logged path', async () => {
      await app.inject({ method: 'GET', url: '/with-query?secret=password&token=abc123' });

      const infoLogs = logCalls.filter((l) => l.level === 'info');
      const logObj = infoLogs[0].obj as { req: { path: string } };
      expect(logObj.req.path).toBe('/with-query');
      expect(logObj.req.path).not.toContain('secret');
    });

    it('includes response time in log entry', async () => {
      await app.inject({ method: 'GET', url: '/success' });

      const infoLogs = logCalls.filter((l) => l.level === 'info');
      const logObj = infoLogs[0].obj as { req: { responseTimeMs: number } };
      expect(typeof logObj.req.responseTimeMs).toBe('number');
      expect(logObj.req.responseTimeMs).toBeGreaterThanOrEqual(0);
    });

    it('includes request ID in log entry', async () => {
      await app.inject({ method: 'GET', url: '/success' });

      const infoLogs = logCalls.filter((l) => l.level === 'info');
      const logObj = infoLogs[0].obj as { req: { requestId: string } };
      expect(logObj.req.requestId).toBeDefined();
      expect(logObj.req.requestId).toHaveLength(16);
    });
  });

  describe('logAuthDecision', () => {
    let app: FastifyInstance;
    let logCalls: Array<{ level: string; obj: unknown; msg: string }>;

    beforeEach(async () => {
      logCalls = [];

      app = Fastify({ logger: false });
      await app.register(requestLogger);

      app.addHook('onRequest', async (request) => {
        request.log = {
          info: (obj: unknown, msg: string) => logCalls.push({ level: 'info', obj, msg }),
          warn: (obj: unknown, msg: string) => logCalls.push({ level: 'warn', obj, msg }),
          error: (obj: unknown, msg: string) => logCalls.push({ level: 'error', obj, msg }),
          debug: (obj: unknown, msg: string) => logCalls.push({ level: 'debug', obj, msg }),
        } as unknown as typeof request.log;
      });

      app.get('/auth-allowed', async (request) => {
        logAuthDecision(request, 'allowed', 'trusted peer');
        return { ok: true };
      });

      app.get('/auth-denied', async (request) => {
        logAuthDecision(request, 'denied', 'peer not trusted');
        return { ok: true };
      });

      app.get('/auth-skipped', async (request) => {
        logAuthDecision(request, 'skipped', 'public endpoint');
        return { ok: true };
      });

      app.get('/auth-with-peer', async (request) => {
        // Simulate unverified peer (identified but not authenticated)
        request.peer = {
          publicKey: 'ed25519:ABC123DEF456GHI789JKL012MNO345PQR678',
          timestamp: Date.now(),
        };
        logAuthDecision(request, 'denied', 'peer not trusted');
        return { ok: true };
      });

      app.get('/auth-with-authenticated-peer', async (request) => {
        request.authenticatedPeer = {
          nickname: 'alice.home',
          publicKey: 'ed25519:ABC123...',
          timestamp: Date.now(),
        };
        logAuthDecision(request, 'allowed', 'trusted peer');
        return { ok: true };
      });

      await app.ready();
    });

    afterEach(async () => {
      await app.close();
    });

    it('logs allowed decisions at debug level', async () => {
      await app.inject({ method: 'GET', url: '/auth-allowed' });

      const debugLogs = logCalls.filter((l) => l.level === 'debug');
      expect(debugLogs.length).toBeGreaterThanOrEqual(1);

      const authLog = debugLogs.find((l) => l.msg.includes('auth decision'));
      expect(authLog).toBeDefined();
      expect(authLog!.msg).toBe('auth decision: allowed');

      const logObj = authLog!.obj as { auth: { decision: string; reason: string } };
      expect(logObj.auth.decision).toBe('allowed');
      expect(logObj.auth.reason).toBe('trusted peer');
    });

    it('logs denied decisions at warn level', async () => {
      await app.inject({ method: 'GET', url: '/auth-denied' });

      const warnLogs = logCalls.filter((l) => l.level === 'warn' && l.msg.includes('auth'));
      expect(warnLogs).toHaveLength(1);
      expect(warnLogs[0].msg).toBe('auth decision: denied');

      const logObj = warnLogs[0].obj as { auth: { decision: string; reason: string } };
      expect(logObj.auth.decision).toBe('denied');
      expect(logObj.auth.reason).toBe('peer not trusted');
    });

    it('logs skipped decisions at debug level', async () => {
      await app.inject({ method: 'GET', url: '/auth-skipped' });

      const debugLogs = logCalls.filter((l) => l.level === 'debug' && l.msg.includes('auth'));
      expect(debugLogs.length).toBeGreaterThanOrEqual(1);

      const authLog = debugLogs.find((l) => l.msg.includes('skipped'));
      expect(authLog).toBeDefined();

      const logObj = authLog!.obj as { auth: { decision: string } };
      expect(logObj.auth.decision).toBe('skipped');
    });

    it('includes request ID in auth log entry', async () => {
      await app.inject({ method: 'GET', url: '/auth-allowed' });

      const debugLogs = logCalls.filter((l) => l.level === 'debug' && l.msg.includes('auth'));
      const logObj = debugLogs[0].obj as { auth: { requestId: string } };
      expect(logObj.auth.requestId).toBeDefined();
      expect(logObj.auth.requestId).toHaveLength(16);
    });

    it('truncates public key for unverified peer', async () => {
      await app.inject({ method: 'GET', url: '/auth-with-peer' });

      const warnLogs = logCalls.filter((l) => l.level === 'warn' && l.msg.includes('auth'));
      const logObj = warnLogs[0].obj as { auth: { peer: string } };
      // First 20 chars + "..." = 23 chars total
      expect(logObj.auth.peer).toBe('ed25519:ABC123DEF456...');
      expect(logObj.auth.peer.length).toBe(23);
    });

    it('uses nickname for authenticated peer', async () => {
      await app.inject({ method: 'GET', url: '/auth-with-authenticated-peer' });

      const debugLogs = logCalls.filter((l) => l.level === 'debug' && l.msg.includes('auth'));
      const logObj = debugLogs[0].obj as { auth: { peer: string } };
      expect(logObj.auth.peer).toBe('alice.home');
    });
  });
});
