// @vitest-environment happy-dom
import { test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../lib/device-rpc.ts', () => ({ deviceFetch: vi.fn() }));

import { RoadFriends, useRoadFriends } from './RoadFriends.tsx';
import { deviceFetch } from '../lib/device-rpc.ts';

const GATEWAY = 'https://node.example:8443';
const dummyKey = {} as CryptoKeyPair;

function reply(body: unknown, status = 200): Response {
  return { ok: status < 300, status, json: async () => body } as unknown as Response;
}

const PEERS = [
  { id: 'p1', nickname: 'bob', status: 'trusted', cardUpToDate: true, nextAttemptAt: null },
  { id: 'p2', nickname: 'carol', status: 'invited', cardUpToDate: false, nextAttemptAt: null },
  { id: 'p3', nickname: 'dave', status: 'invite_failed', cardUpToDate: false, nextAttemptAt: '2026-12-16T22:05:00Z' },
  { id: 'p4', nickname: 'erin', status: 'trusted', cardUpToDate: false, nextAttemptAt: '2026-12-16T22:05:00Z' },
];

// DeviceView holds the list; this stands in for it.
function Page({ connected = true }: { connected?: boolean }) {
  const { friends, reload } = useRoadFriends(GATEWAY, dummyKey, connected);
  return (
    <RoadFriends
      gatewayUrl={GATEWAY}
      keyPair={dummyKey}
      connected={connected}
      friends={friends}
      reload={reload}
      onOpenHome={() => {}}
    />
  );
}

beforeEach(() => {
  vi.mocked(deviceFetch).mockReset();
});

test('lists your friends, and the invites that wait, each with its status', async () => {
  vi.mocked(deviceFetch).mockResolvedValue(reply({ peers: PEERS }));
  render(<Page />);

  const list = await screen.findByRole('list', { name: 'Your friends' });
  expect(list).toHaveTextContent(/bob Has your latest card\./);
  expect(list).toHaveTextContent(/erin Not your latest card yet\. Next try at /);
  expect(screen.queryByRole('button', { name: 'Send card bob' })).not.toBeInTheDocument();
  const waiting = screen.getByRole('list', { name: 'Waiting' });
  expect(waiting).toHaveTextContent(/carol.*They become friends when they add you too/);
  expect(waiting).toHaveTextContent(/dave.*Waiting for dave's node\. Next try at /);
  expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'GET', '/device-rpc/peers', null);
});

test('Retry sends a waiting invite again, and shows the new status', async () => {
  vi.mocked(deviceFetch).mockImplementation(async (_url, _key, method, path) => {
    if (method === 'POST' && path === '/device-rpc/peers/p3/retry') return reply({ ok: true, status: 'trusted' });
    return reply({ peers: PEERS });
  });
  render(<Page />);

  await userEvent.click(await screen.findByRole('button', { name: 'Retry dave' }));

  expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'POST', '/device-rpc/peers/p3/retry', null);
  expect(await screen.findByText('You and dave are friends.')).toBeInTheDocument();
});

test('a Retry that still can not reach the friend says your node keeps trying', async () => {
  vi.mocked(deviceFetch).mockImplementation(async (_url, _key, method) =>
    method === 'POST' ? reply({ error: 'Invite delivery failed' }, 502) : reply({ peers: PEERS }),
  );
  render(<Page />);

  await userEvent.click(await screen.findByRole('button', { name: 'Retry dave' }));

  expect(await screen.findByText("Still can not reach dave's node. Your node keeps trying.")).toBeInTheDocument();
});

test('with no connection, the page says it can not load the list', async () => {
  render(<Page connected={false} />);

  expect(screen.getByText(/Can not reach your node, so this list can not load/)).toBeInTheDocument();
  await waitFor(() => expect(deviceFetch).not.toHaveBeenCalled());
});

test('Send card sends your card to a friend who does not have your latest one', async () => {
  vi.mocked(deviceFetch).mockImplementation(async (_url, _key, method, path) => {
    if (method === 'POST' && path === '/device-rpc/peers/p4/send-card') return reply({ ok: true, cardUpToDate: true });
    return reply({ peers: PEERS });
  });
  render(<Page />);

  await userEvent.click(await screen.findByRole('button', { name: 'Send card erin' }));

  expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'POST', '/device-rpc/peers/p4/send-card', null);
  expect(await screen.findByText('erin has your latest card.')).toBeInTheDocument();
});

test('the page shows what it holds below the invites that wait', async () => {
  vi.mocked(deviceFetch).mockResolvedValue(reply({ peers: PEERS }));
  render(
    <RoadFriends
      gatewayUrl={GATEWAY}
      keyPair={dummyKey}
      connected
      friends={PEERS as never}
      reload={async () => {}}
      onOpenHome={() => {}}
    >
      <p>Saved codes here</p>
    </RoadFriends>,
  );

  expect(screen.getByText('Saved codes here')).toBeInTheDocument();
});
