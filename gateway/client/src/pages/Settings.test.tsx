// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Settings } from './Settings.tsx';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function res(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as Response;
}

const identity = {
  nickname: 'my-node',
  publicKey: 'ed25519:abc',
  nodeUrl: 'https://node.example:8443',
  contactCard: { endpoints: ['https://node.example:8443'] },
};

/** Answer each page load by URL, so the Let's Encrypt answer can vary per test. */
function answerPageLoads(letsEncrypt: unknown) {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);

    if (url === '/identity') return res(identity);
    if (url === '/identity/letsencrypt') return res(letsEncrypt);
    if (url === '/identity/devices') return res([]);
    if (url === '/identity/webhook') return res({ url: null, lastFiredAt: null, lastError: null, lastAddress: null, lastKind: null });

    return res(null);
  });
}

test("says Let's Encrypt is off and how to turn it on", async () => {
  answerPageLoads({ enabled: false, hasCert: false, notAfter: null, lastAttemptAt: null, lastError: null });
  render(<Settings />);
  expect(await screen.findByText(/^Off\./)).toBeInTheDocument();
  expect(screen.getByText('IDK_LETSENCRYPT_EMAIL')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('shows when the certificate runs out', async () => {
  answerPageLoads({
    enabled: true,
    hasCert: true,
    notAfter: '2027-03-01T00:00:00.000Z',
    lastAttemptAt: '2026-12-01T03:00:00.000Z',
    lastError: null,
  });
  render(<Settings />);
  expect(await screen.findByText(/^Certificate valid until /)).toBeInTheDocument();
  expect(screen.getByText(/^Last attempt: /)).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('shows the last error when the last attempt failed', async () => {
  answerPageLoads({
    enabled: true,
    hasCert: false,
    notAfter: null,
    lastAttemptAt: '2026-12-01T03:00:00.000Z',
    lastError: 'Duck DNS refused the TXT record',
  });
  render(<Settings />);
  expect(await screen.findByText('No certificate yet.')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('The last attempt failed: Duck DNS refused the TXT record');
});
