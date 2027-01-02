// @vitest-environment happy-dom
import { test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../lib/device-rpc.ts', () => ({ deviceFetch: vi.fn() }));

import { RoadApps } from './RoadApps.tsx';
import { deviceFetch } from '../lib/device-rpc.ts';

const DOOR = 'https://alice.duckdns.org';
const ADMIN_PAGE = 'https://alice-admin.duckdns.org/admin/';
const dummyKey = {} as CryptoKeyPair;

function reply(body: unknown, ok = true): Response {
  return { ok, status: ok ? 200 : 500, json: async () => body } as unknown as Response;
}

beforeEach(() => {
  vi.mocked(deviceFetch).mockReset();
});

test('lists your apps, each linked at its public name', async () => {
  vi.mocked(deviceFetch).mockResolvedValue(
    reply({
      apps: [
        { name: 'social', url: 'https://social.alice.duckdns.org:8446/' },
        { name: 'photos', url: 'https://photos.alice.duckdns.org:8446/' },
      ],
      adminPage: null,
    }),
  );
  render(<RoadApps gatewayUrl={DOOR} keyPair={dummyKey} connected />);

  expect(await screen.findByRole('link', { name: 'Open social' })).toHaveAttribute(
    'href',
    'https://social.alice.duckdns.org:8446/',
  );
  expect(screen.getByRole('link', { name: 'Open photos' })).toBeInTheDocument();
  expect(deviceFetch).toHaveBeenCalledWith(DOOR, dummyKey, 'GET', '/device-rpc/apps', null);
});

test('leaves out a link that is not https', async () => {
  vi.mocked(deviceFetch).mockResolvedValue(
    reply({ apps: [{ name: 'bad', url: 'javascript:alert(1)' }], adminPage: 'javascript:alert(1)' }),
  );
  render(<RoadApps gatewayUrl={DOOR} keyPair={dummyKey} connected />);

  expect(await screen.findByText('No apps to open.')).toBeInTheDocument();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
});

test('asks for nothing until the device is signed in', () => {
  render(<RoadApps gatewayUrl={DOOR} keyPair={dummyKey} connected={false} />);

  expect(screen.getByText(/Your apps show here when this phone reaches your node/)).toBeInTheDocument();
  expect(deviceFetch).not.toHaveBeenCalled();
});

test('links to the admin page, which opens only at home, with no test from the page', async () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  vi.mocked(deviceFetch).mockResolvedValue(reply({ apps: [], adminPage: ADMIN_PAGE }));
  render(<RoadApps gatewayUrl={DOOR} keyPair={dummyKey} connected />);

  expect(await screen.findByRole('link', { name: 'At home: open the admin page' })).toHaveAttribute('href', ADMIN_PAGE);
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

test('with no admin name, shows no admin page link', async () => {
  vi.mocked(deviceFetch).mockResolvedValue(reply({ apps: [], adminPage: null }));
  render(<RoadApps gatewayUrl={DOOR} keyPair={dummyKey} connected />);

  await screen.findByText('No apps to open.');
  expect(screen.queryByRole('link', { name: /admin page/ })).not.toBeInTheDocument();
});
