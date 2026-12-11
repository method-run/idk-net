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
