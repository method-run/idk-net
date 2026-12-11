import { describe, it, expect, vi } from 'vitest';
import { createHandler } from './handler.mjs';
import { DEFAULT_LAN_CIDRS } from './lib.mjs';

/**
 * Build a fake req/res pair for invoking the handler directly. We avoid going
 * through node:http because the network plumbing isn't what we're testing.
 */
function fakeRequest({ method = 'GET', url = '/lan-ip', sourceIp = '127.0.0.1' }) {
  const headers = {};
  let statusCode = 0;
  let body = '';
  const req = { method, url, socket: { remoteAddress: sourceIp } };
  const res = {
    set statusCode(v) {
      statusCode = v;
    },
    get statusCode() {
      return statusCode;
    },
    setHeader(k, v) {
      headers[k] = v;
    },
    end(chunk) {
      body = chunk ?? '';
    },
  };

  return {
    req,
    res,
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
    headers,
  };
}

const FAKE_INTERFACES = {
  lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
  en0: [{ address: '192.168.1.50', family: 'IPv4', internal: false }],
};

describe('createHandler', () => {
  const baseConfig = {
    lanCidrs: DEFAULT_LAN_CIDRS,
    log: { info: () => {}, warn: () => {} },
    getInterfaces: () => FAKE_INTERFACES,
  };

  it('GET /lan-ip returns the detected host LAN IP to LAN callers', () => {
    const handle = createHandler(baseConfig);
    const r = fakeRequest({ sourceIp: '192.168.1.20' });
    handle(r.req, r.res);
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ ip: '192.168.1.50' });
    expect(r.headers['Cache-Control']).toBe('no-store');
  });

  it('accepts IPv6 loopback as a LAN caller', () => {
    const handle = createHandler(baseConfig);
    const r = fakeRequest({ sourceIp: '::1' });
    handle(r.req, r.res);
    expect(r.statusCode).toBe(200);
  });

  it('returns 404 to non-LAN callers, with no body', () => {
    const handle = createHandler(baseConfig);
    const r = fakeRequest({ sourceIp: '203.0.113.9' });
    handle(r.req, r.res);
    expect(r.statusCode).toBe(404);
    expect(r.body).toBe('');
  });

  it('returns 404 for any other path or method', () => {
    const handle = createHandler(baseConfig);

    for (const [method, url] of [
      ['POST', '/lan-ip'],
      ['GET', '/attest'],
      ['GET', '/'],
    ]) {
      const r = fakeRequest({ method, url });
      handle(r.req, r.res);
      expect(r.statusCode).toBe(404);
    }
  });

  it('logs a warning when rejecting a non-LAN caller (operator diagnostics)', () => {
    const warn = vi.fn();
    const handle = createHandler({ ...baseConfig, log: { info: () => {}, warn } });
    const r = fakeRequest({ sourceIp: '8.8.8.8' });
    handle(r.req, r.res);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain('8.8.8.8');
  });

  it('honors a narrowed LAN CIDR list', () => {
    const handle = createHandler({ ...baseConfig, lanCidrs: ['127.0.0.0/8'] });
    const ok = fakeRequest({ sourceIp: '127.0.0.1' });
    handle(ok.req, ok.res);
    expect(ok.statusCode).toBe(200);
    const no = fakeRequest({ sourceIp: '192.168.1.20' });
    handle(no.req, no.res);
    expect(no.statusCode).toBe(404);
  });

  it('returns null when the host has no private address', () => {
    const handle = createHandler({ ...baseConfig, getInterfaces: () => ({}) });
    const r = fakeRequest({});
    handle(r.req, r.res);
    expect(JSON.parse(r.body)).toEqual({ ip: null });
  });
});
