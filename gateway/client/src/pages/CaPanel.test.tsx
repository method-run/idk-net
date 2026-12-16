// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));

import { CaPanel, CaNotice } from './CaPanel.tsx';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  // Any other call, such as the new CA, finds nothing.
  fetchMock.mockResolvedValue(res(null));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals(); // restore fetch so nothing leaks into other test files
});

function res(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as Response;
}

const P384 = { keyType: 'P-384', notBefore: '2026-12-01T00:00:00Z', notAfter: '2036-11-29T00:00:00Z', warnings: [] };

test('the CA panel shows the key type, the dates, and a download link', async () => {
  fetchMock.mockResolvedValueOnce(res(P384));
  render(<CaPanel />);

  expect(await screen.findByText('P-384')).toBeInTheDocument();
  expect(screen.getByText(new Date('2036-11-29T00:00:00Z').toLocaleDateString())).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Download the CA' })).toHaveAttribute('href', '/identity/ca-cert');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('the CA panel warns about an older key type and an end date within a year', async () => {
  fetchMock.mockResolvedValueOnce(res({ ...P384, keyType: 'P-256', warnings: ['old-key-type', 'ends-soon'] }));
  render(<CaPanel />);

  const alerts = await screen.findAllByRole('alert');
  expect(alerts.map((a) => a.textContent)).toEqual([
    expect.stringContaining('older key type'),
    expect.stringContaining('ends within a year'),
  ]);
});

test('the CA panel says so when the node has no CA', async () => {
  fetchMock.mockResolvedValueOnce(res({ error: 'none' }, false, 404));
  render(<CaPanel />);

  expect(await screen.findByText(/no personal CA yet/i)).toBeInTheDocument();
});

test('the dashboard notice shows only when the CA has a warning, and links to Settings', async () => {
  fetchMock.mockResolvedValueOnce(res({ ...P384, keyType: 'P-256', warnings: ['old-key-type'] }));
  render(<CaNotice />);

  expect(await screen.findByRole('link', { name: 'See the CA in Settings' })).toHaveAttribute('href', '/settings');
});

test('the dashboard notice stays hidden when the CA is fine', async () => {
  fetchMock.mockResolvedValueOnce(res(P384));
  const { container } = render(<CaNotice />);

  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/identity/ca'));
  expect(container).toBeEmptyDOMElement();
});

const NEXT = { keyType: 'P-384', notBefore: '2026-12-14T00:00:00Z', notAfter: '2036-12-12T00:00:00Z', warnings: [] };

const OVERLAP = { endsAt: '2027-01-13T00:00:00Z', latestEnd: '2036-11-27T00:00:00Z' };
const EXTENDED = { endsAt: '2027-02-12T00:00:00Z', latestEnd: '2036-11-27T00:00:00Z' };

// Answer the CA panel's calls. `next` is the new CA and `overlap` the overlap, or null.
// `trusted` says whether this browser still opens the page after a switch.
function answerCa(next: unknown, overlap: unknown = null, trusted = true) {
  let state = { next, overlap };
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';

    if (url.startsWith('http')) {
      if (!trusted) throw new TypeError('Failed to fetch');
      return res(null);
    }

    if (url === '/identity/ca') return res({ ...P384, keyType: 'P-256', warnings: ['old-key-type'] });
    if (url === '/identity/ca/next' && method === 'POST') return res((state = { ...state, next: NEXT }).next);
    if (url === '/identity/ca/next' && method === 'DELETE') {
      state = { ...state, next: null };
      return res({ ok: true });
    }
    if (url === '/identity/ca/next') return res(state.next);
    if (url === '/identity/ca/switch') {
      state = { next: null, overlap: OVERLAP };
      return res(OVERLAP);
    }
    if (url === '/identity/ca/overlap/extend') return res((state = { ...state, overlap: EXTENDED }).overlap);
    if (url === '/identity/ca/overlap' && method === 'DELETE') {
      state = { ...state, overlap: null };
      return res({ ok: true });
    }
    if (url === '/identity/ca/overlap') return res(state.overlap);
    return res(null);
  });
}

test('the owner prepares a new CA, and the panel offers its download', async () => {
  answerCa(null);
  render(<CaPanel />);

  await userEvent.click(await screen.findByRole('button', { name: 'Prepare a new CA' }));

  expect(await screen.findByRole('link', { name: 'Download the new CA' })).toHaveAttribute(
    'href',
    '/identity/ca-cert/next',
  );
  expect(screen.getByText(/Both work until you switch/)).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith('/identity/ca/next', { method: 'POST' });
});

test('the owner can cancel the new CA, after a confirm', async () => {
  answerCa(NEXT);
  vi.stubGlobal('confirm', () => true);
  render(<CaPanel />);

  await userEvent.click(await screen.findByRole('button', { name: 'Cancel the new CA' }));

  expect(await screen.findByRole('button', { name: 'Prepare a new CA' })).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith('/identity/ca/next', { method: 'DELETE' });
});

test('the owner switches to the new CA, after a confirm, and the panel shows the overlap', async () => {
  answerCa(NEXT);
  vi.stubGlobal('confirm', () => true);
  render(<CaPanel />);

  await userEvent.click(await screen.findByRole('button', { name: 'Switch to the new CA' }));

  expect(await screen.findByText(/You switched to the new CA/)).toHaveTextContent(
    new Date(OVERLAP.endsAt).toLocaleDateString(),
  );
  expect(fetchMock).toHaveBeenCalledWith('/identity/ca/switch', { method: 'POST' });
  expect(screen.queryByText(/does not trust the new CA/)).toBeNull();
});

test('after the switch, a browser that does not trust the new CA is told to install it and reload', async () => {
  answerCa(NEXT, null, false);
  vi.stubGlobal('confirm', () => true);
  render(<CaPanel />);

  await userEvent.click(await screen.findByRole('button', { name: 'Switch to the new CA' }));

  expect(await screen.findByText(/This browser does not trust the new CA yet/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
});

test('during the overlap, the owner can extend it by 30 days, or end it at once after a confirm', async () => {
  answerCa(null, OVERLAP);
  vi.stubGlobal('confirm', () => true);
  render(<CaPanel />);

  await userEvent.click(await screen.findByRole('button', { name: 'Extend by 30 days' }));
  expect(await screen.findByText(new RegExp(new Date(EXTENDED.endsAt).toLocaleDateString()))).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'End the overlap now' }));
  expect(await screen.findByRole('button', { name: 'Prepare a new CA' })).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith('/identity/ca/overlap', { method: 'DELETE' });
});

test('the overlap can not be extended past the old CA', async () => {
  answerCa(null, { endsAt: OVERLAP.latestEnd, latestEnd: OVERLAP.latestEnd });
  render(<CaPanel />);

  expect(await screen.findByRole('button', { name: 'Extend by 30 days' })).toBeDisabled();
});

// The overlap, with this list of who has the new CA.
function answerOverlapStatus(status: unknown) {
  fetchMock.mockImplementation(async (url: string) => {
    if (url === '/identity/ca') return res(P384);
    if (url === '/identity/ca/overlap') return res(OVERLAP);
    if (url === '/identity/ca/overlap/status') return res(status);
    return res(null);
  });
}

const LAN = { name: '192.168.1.20', letsEncrypt: false };
const PUBLIC_IP = { name: '203.0.113.5', letsEncrypt: false };
const DUCK = { name: 'a.duckdns.org', letsEncrypt: true };

test('during the overlap, the panel lists each device with the addresses it used, and no friends', async () => {
  answerOverlapStatus({
    devices: [
      { nickname: 'pixel', state: 'not-yet', home: LAN, road: null },
      { nickname: 'pad', state: 'not-tested', home: DUCK, road: PUBLIC_IP },
      { nickname: 'laptop', state: 'not-needed', home: DUCK, road: null },
    ],
    everyone: false,
  });
  render(<CaPanel />);

  expect(await screen.findByText(/^pixel: not yet/)).toHaveTextContent('pixel: not yet (home: 192.168.1.20)');
  expect(screen.getByText(/^pad:/)).toHaveTextContent(
    'pad: needs the new CA, not tested (home: a.duckdns.org, road: 203.0.113.5)',
  );
  expect(screen.getByText(/^laptop:/)).toHaveTextContent(
    "laptop: not needed, uses Let's Encrypt (home: a.duckdns.org)",
  );
  expect(screen.queryByText(/Every device has the new CA/)).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Friends' })).toBeNull();
});

test('when every device has the new CA, the panel offers to end the overlap', async () => {
  answerOverlapStatus({
    devices: [{ nickname: 'laptop', state: 'not-needed', home: DUCK, road: null }],
    everyone: true,
  });
  render(<CaPanel />);

  expect(await screen.findByText('Every device has the new CA. You can end the overlap now.')).toBeInTheDocument();
});

test('during the overlap, the dashboard notice counts the devices without the new CA, but not those that do not need it', async () => {
  answerOverlapStatus({
    devices: [
      { nickname: 'pixel', state: 'not-tested', home: DUCK, road: PUBLIC_IP },
      { nickname: 'laptop', state: 'not-needed', home: DUCK, road: null },
    ],
    everyone: false,
  });
  render(<CaNotice />);

  expect(await screen.findByText(/1 device does not have the new CA yet/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'See the CA in Settings' })).toHaveAttribute('href', '/settings');
});

test('the CA panel says which names the CA works for, and warns about a CA with no name limit', async () => {
  fetchMock.mockResolvedValueOnce(res({ ...P384, warnings: ['no-name-limit'] }));
  render(<CaPanel />);

  expect(await screen.findByRole('alert')).toHaveTextContent(/can sign any name.*Replace it when you can/);
  expect(screen.getByText(/works for .idknet, localhost, .local, and .home.arpa names/)).toBeInTheDocument();
});

test('the CA panel says how to install the CA, and that iOS trusts it on a second Settings page', async () => {
  fetchMock.mockResolvedValueOnce(res(P384));
  render(<CaPanel />);

  await userEvent.click(await screen.findByText('How to install it'));

  expect(screen.getByText(/Mac:/)).toHaveTextContent(/Always Trust/);
  expect(screen.getByText(/iPhone or iPad:/)).toHaveTextContent(
    /two Settings pages.*VPN & Device Management.*Certificate Trust Settings/,
  );
  expect(screen.getByText(/Android:/)).toHaveTextContent(/CA certificate/);
});
