// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// The camera can't run in tests. The fake scanner is a button that hands back the
// text the test puts in scanText, as if the camera had read it from a QR code.
let scanText = '';
vi.mock('./QrScanner.tsx', () => ({
  QrScanner: ({ onResult }: { onResult: (text: string) => void }) => (
    <button type="button" onClick={() => onResult(scanText)}>
      Fake scan
    </button>
  ),
}));

import { Peers } from './Peers.tsx';

const fetchMock = vi.fn();
const FRIEND = { nickname: 'December-B', public_key: 'ed25519:abc', endpoints: ['https://203.0.113.9:9443'] };

function res(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as Response;
}

/** Open the scanner and let the fake camera read scanText. */
async function scan(text: string) {
  scanText = text;
  await userEvent.click(await screen.findByRole('button', { name: 'Scan their code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Fake scan' }));
}

beforeEach(() => {
  scanText = '';
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => res([]));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('scan a card: it fills the form, and Add sends it', async () => {
  render(<Peers />);
  await scan(JSON.stringify(FRIEND));

  expect(screen.getByRole('status')).toHaveTextContent("Scanned December-B's card. Check it, then add the peer.");
  expect(JSON.parse((screen.getByLabelText('Contact card JSON') as HTMLTextAreaElement).value)).toEqual(FRIEND);

  await userEvent.click(screen.getByRole('button', { name: 'Add' }));
  const post = fetchMock.mock.calls.find(([url, init]) => url === '/peers' && init?.method === 'POST');
  expect(JSON.parse(post![1].body)).toEqual({ contactCard: FRIEND });
});

test('scan a QR code that is not a card: says so, and fills nothing', async () => {
  render(<Peers />);
  await scan('https://example.com/not-a-card');

  expect(screen.getByRole('alert')).toHaveTextContent('That QR code is not a contact card.');
  expect((screen.getByLabelText('Contact card JSON') as HTMLTextAreaElement).value).toBe('');
});

test('a refused add shows the reason under the Add button', async () => {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
    url === '/peers' && init?.method === 'POST'
      ? res({ error: 'Peer with this public key already exists' }, false, 409)
      : res([]),
  );
  render(<Peers />);
  await scan(JSON.stringify(FRIEND));
  await userEvent.click(screen.getByRole('button', { name: 'Add' }));

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Peer with this public key already exists');
  // Right after the form, not at the top of the page.
  expect(alert.previousElementSibling?.tagName).toBe('FORM');
});

const TRUSTED = {
  id: 'p1',
  nickname: 'December-B',
  publicKey: 'ed25519:abc',
  status: 'trusted',
  endpoints: ['https://203.0.113.9:9443'],
  notes: null,
  addedAt: '2026-12-01T00:00:00Z',
};

test('a friend with your latest card says so, and has no Send now button', async () => {
  fetchMock.mockImplementation(async () => res([{ ...TRUSTED, cardUpToDate: true }]));
  render(<Peers />);

  expect(await screen.findByText('Has your latest card')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Send now' })).toBeNull();
});

test('a friend without your latest card shows the next try and the last error', async () => {
  fetchMock.mockImplementation(async () =>
    res([
      {
        ...TRUSTED,
        cardUpToDate: false,
        cardNextAttemptAt: '2026-12-13T14:05:00Z',
        cardLastError: 'Connection refused',
      },
    ]),
  );
  render(<Peers />);

  expect(await screen.findByText(/Not yet\. Next try at/)).toBeInTheDocument();
  expect(screen.getByText(/Connection refused/)).toBeInTheDocument();
});

test('Send now sends your card to that friend, then shows the new state', async () => {
  let upToDate = false;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === '/peers/p1/send-card' && init?.method === 'POST') {
      upToDate = true;
      return res({ ok: true, cardUpToDate: true, cardLastError: null });
    }

    return res([{ ...TRUSTED, cardUpToDate: upToDate, cardNextAttemptAt: null, cardLastError: null }]);
  });
  render(<Peers />);

  await userEvent.click(await screen.findByRole('button', { name: 'Send now' }));

  expect(await screen.findByText('Has your latest card')).toBeInTheDocument();
});

test('Send now that fails shows the reason', async () => {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
    url === '/peers/p1/send-card' && init?.method === 'POST'
      ? res({ ok: false, cardUpToDate: false, cardLastError: 'Connection refused' }, false, 502)
      : res([{ ...TRUSTED, cardUpToDate: false, cardNextAttemptAt: null, cardLastError: null }]),
  );
  render(<Peers />);

  await userEvent.click(await screen.findByRole('button', { name: 'Send now' }));

  expect(await screen.findByText(/Could not send your card to December-B: Connection refused/)).toBeInTheDocument();
});
