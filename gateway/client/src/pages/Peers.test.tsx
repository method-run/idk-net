// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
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
const FRIEND_CODE = `IDK4:${'b'.repeat(64)};https://203.0.113.9:9443;December-B`;
const OWN_CODE = `IDK4:${'o'.repeat(64)};https://198.51.100.1:8443;me`;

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

// The node's answers: your own code on /identity, and `added` for POST /peers.
function node(added: Response) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === '/identity') return res({ codeText: OWN_CODE });
    if (url === '/peers' && init?.method === 'POST') return added;
    return res([]);
  });
}

function postedBody() {
  const post = fetchMock.mock.calls.find(([url, init]) => url === '/peers' && init?.method === 'POST');
  return post ? JSON.parse(post[1].body) : undefined;
}

test('scan a code: it says who it is for, and Add friend sends the code text', async () => {
  node(res({ nickname: 'December-B', status: 'invited' }, true, 201));
  render(<Peers />);
  await scan(FRIEND_CODE);

  expect(screen.getByText(/at https:\/\/203/)).toHaveTextContent('Add December-B at https://203.0.113.9:9443?');

  await userEvent.click(screen.getByRole('button', { name: 'Add friend' }));

  expect(postedBody()).toEqual({ code: FRIEND_CODE });
  expect(await screen.findByText(/Now show December-B your code/)).toBeInTheDocument();
});

test('paste a message with a code: it finds the code, and says to send yours when they are not friends yet', async () => {
  node(res({ nickname: 'December-B', status: 'invited' }, true, 201));
  render(<Peers />);
  await userEvent.type(
    await screen.findByLabelText('Or paste the message with their code'),
    `Add me on idk-net: ${FRIEND_CODE}`,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  await userEvent.click(screen.getByRole('button', { name: 'Add friend' }));

  expect(postedBody()).toEqual({ code: FRIEND_CODE });
  expect(await screen.findByText(/Now send December-B your code/)).toBeInTheDocument();
});

test('an add that the friend already answered says you are friends', async () => {
  node(res({ nickname: 'December-B', status: 'trusted' }, true, 201));
  render(<Peers />);
  await scan(FRIEND_CODE);
  await userEvent.click(screen.getByRole('button', { name: 'Add friend' }));

  expect(await screen.findByText('You and December-B are friends.')).toBeInTheDocument();
});

test('an add with no answer says your node keeps trying', async () => {
  node(res({ nickname: 'December-B', status: 'invite_failed' }, true, 201));
  render(<Peers />);
  await scan(FRIEND_CODE);
  await userEvent.click(screen.getByRole('button', { name: 'Add friend' }));

  expect(await screen.findByText(/Waiting for December-B's node\. Your node keeps trying\./)).toBeInTheDocument();
});

test('scan a QR code that is not a code, or your own code: says so, and sends nothing', async () => {
  node(res({}, true, 201));
  render(<Peers />);
  await scan('{"version":3}');

  expect(screen.getByRole('alert')).toHaveTextContent('That is not an idk-net code.');

  // Let your own code load before the second scan.
  await vi.waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url === '/identity')).toBe(true));
  await act(async () => {});
  await scan(OWN_CODE);

  expect(screen.getByRole('alert')).toHaveTextContent('That is your own code.');
  expect(postedBody()).toBeUndefined();
});

test('a refused add shows the reason', async () => {
  node(res({ error: 'You already added this friend' }, false, 409));
  render(<Peers />);
  await scan(FRIEND_CODE);
  await userEvent.click(screen.getByRole('button', { name: 'Add friend' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('You already added this friend');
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

test('a friend with your latest card says so, and has no Send card button', async () => {
  fetchMock.mockImplementation(async () => res([{ ...TRUSTED, cardUpToDate: true }]));
  render(<Peers />);

  expect(await screen.findByText('Has your latest card')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Send card/ })).toBeNull();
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

test('Send card sends your card to that friend, then shows the new state', async () => {
  let upToDate = false;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === '/peers/p1/send-card' && init?.method === 'POST') {
      upToDate = true;
      return res({ ok: true, cardUpToDate: true, cardLastError: null });
    }

    return res([{ ...TRUSTED, cardUpToDate: upToDate, cardNextAttemptAt: null, cardLastError: null }]);
  });
  render(<Peers />);

  await userEvent.click(await screen.findByRole('button', { name: 'Send card December-B' }));

  expect(await screen.findByText('Has your latest card')).toBeInTheDocument();
});

test('Send card that fails shows the reason', async () => {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
    url === '/peers/p1/send-card' && init?.method === 'POST'
      ? res({ ok: false, cardUpToDate: false, cardLastError: 'Connection refused' }, false, 502)
      : res([{ ...TRUSTED, cardUpToDate: false, cardNextAttemptAt: null, cardLastError: null }]),
  );
  render(<Peers />);

  await userEvent.click(await screen.findByRole('button', { name: 'Send card December-B' }));

  expect(await screen.findByText(/Could not send your card to December-B: Connection refused/)).toBeInTheDocument();
});

test('a friend whose node did not answer shows the next try and a Retry button; "not yet" shows neither', async () => {
  fetchMock.mockImplementation(async () =>
    res([
      {
        ...TRUSTED,
        status: 'invite_failed',
        cardNextAttemptAt: '2026-12-13T14:05:00Z',
        cardLastError: 'Connection refused',
      },
      { ...TRUSTED, id: 'p2', nickname: 'Not-Yet', status: 'invited' },
    ]),
  );
  render(<Peers />);

  expect(await screen.findByText(/Waiting for .*'s node\. Next try at/)).toBeInTheDocument();
  expect(screen.getByText(/Connection refused/)).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: /^Retry/ })).toHaveLength(1);
});

test('a friend whose card your node is still fetching shows the wait and Retry, but no Block', async () => {
  fetchMock.mockImplementation(async () =>
    res([{ ...TRUSTED, status: 'card_pending', publicKey: null, cardLastError: "Could not reach your friend's node" }]),
  );
  render(<Peers />);

  expect(await screen.findByText(/Waiting for December-B's node\./)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Retry December-B' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Block/ })).not.toBeInTheDocument();
});

test('an add that stored only the code says your node keeps trying', async () => {
  node(res({ nickname: 'December-B', status: 'card_pending' }, true, 201));
  render(<Peers />);
  await scan(FRIEND_CODE);
  await userEvent.click(screen.getByRole('button', { name: 'Add friend' }));

  expect(await screen.findByText(/Waiting for December-B's node\. Your node keeps trying\./)).toBeInTheDocument();
});
