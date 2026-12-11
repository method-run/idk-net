// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Services } from './Services.tsx';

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

const guestbook = {
  id: 'svc-1',
  name: 'guestbook',
  tier: 'first-party',
  upstreamUrl: 'http://guestbook:3001',
  exposure: 'path',
  egress: 'none',
  enabled: true,
  createdAt: '2026-01-01',
};

test('lists the services with an Open link for an enabled path service', async () => {
  fetchMock.mockResolvedValueOnce(res([guestbook]));
  render(<Services />);
  expect(await screen.findByText('guestbook')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/guestbook/');
});

test('a service that is off shows no Open link', async () => {
  fetchMock.mockResolvedValueOnce(res([{ ...guestbook, enabled: false }]));
  render(<Services />);
  await screen.findByText('guestbook');
  expect(screen.queryByRole('link', { name: 'Open' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Turn on' })).toBeInTheDocument();
});

test('adding a service posts it and reloads the list', async () => {
  fetchMock.mockResolvedValueOnce(res([]));
  fetchMock.mockResolvedValueOnce(res({ ...guestbook, id: 'svc-2', name: 'photos' }, true, 201));
  fetchMock.mockResolvedValueOnce(res([{ ...guestbook, id: 'svc-2', name: 'photos' }]));
  render(<Services />);
  await screen.findByText('No services yet.');

  await userEvent.type(screen.getByLabelText('Name'), 'photos');
  await userEvent.type(screen.getByLabelText('Address inside your network'), 'http://photos:8080');
  await userEvent.click(screen.getByRole('button', { name: 'Add' }));

  expect(await screen.findByText('photos')).toBeInTheDocument();
  const [, init] = fetchMock.mock.calls[1];
  expect(JSON.parse(init.body)).toMatchObject({
    name: 'photos',
    tier: 'byo',
    upstreamUrl: 'http://photos:8080',
    exposure: 'path',
  });
});

test("a refused add shows the node's message", async () => {
  fetchMock.mockResolvedValueOnce(res([]));
  fetchMock.mockResolvedValueOnce(res({ error: "name 'peers' is reserved by the gateway" }, false, 400));
  render(<Services />);
  await screen.findByText('No services yet.');

  await userEvent.type(screen.getByLabelText('Name'), 'peers');
  await userEvent.type(screen.getByLabelText('Address inside your network'), 'http://x:1');
  await userEvent.click(screen.getByRole('button', { name: 'Add' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('reserved');
});
