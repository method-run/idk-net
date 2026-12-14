// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@tanstack/react-router', () => ({
  Outlet: () => null,
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/' }),
}));

// DeviceView has its own tests. Here it only marks that the road screen rendered.
vi.mock('./pages/DeviceView.tsx', () => ({
  DeviceView: () => <p>Road screen</p>,
}));

vi.mock('./lib/device-key.ts', () => ({
  getDeviceKey: vi.fn(),
}));

vi.mock('./lib/ca-check-in.ts', () => ({
  checkInCa: vi.fn(async () => true),
}));

import { App } from './App.tsx';
import { AppProvider } from './context.tsx';
import { getDeviceKey } from './lib/device-key.ts';
import { checkInCa } from './lib/ca-check-in.ts';

const fetchMock = vi.fn();
const dummyKey = {} as CryptoKeyPair;

beforeEach(() => {
  fetchMock.mockReset();
  vi.mocked(getDeviceKey).mockReset();
  vi.mocked(checkInCa).mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderApp() {
  render(
    <AppProvider>
      <App />
    </AppProvider>,
  );
}

/** A request that never answers until the app gives up on it, like a home address seen from the road. */
function hangingFetch(_path: string, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
}

test('away from home, a phone with a device key shows the road screen', async () => {
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
  vi.mocked(getDeviceKey).mockResolvedValue(dummyKey);
  renderApp();
  expect(await screen.findByText('Road screen')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('away from home, an install with no device key says it cannot reach the node', async () => {
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
  vi.mocked(getDeviceKey).mockResolvedValue(null);
  renderApp();
  expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't reach your node");
  expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
});

test('when the home address does not answer, the app stops waiting after a few seconds', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  fetchMock.mockImplementation(hangingFetch);
  vi.mocked(getDeviceKey).mockResolvedValue(dummyKey);
  renderApp();
  expect(screen.getByText('Loading…')).toBeInTheDocument();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(5_000);
  });

  vi.useRealTimers();
  expect(await screen.findByText('Road screen')).toBeInTheDocument();
});

test('a device signed in with the password still runs the CA test once', async () => {
  fetchMock.mockImplementation(async (path: string) =>
    String(path).includes('/auth/status')
      ? new Response(JSON.stringify({ setup: true, loggedIn: true }))
      : new Response(JSON.stringify({ nickname: 'alice', publicKey: 'pk' })),
  );
  vi.mocked(getDeviceKey).mockResolvedValue(dummyKey);
  renderApp();

  await vi.waitFor(() => expect(checkInCa).toHaveBeenCalledWith(dummyKey));
  expect(screen.queryByText('Road screen')).not.toBeInTheDocument();
  expect(checkInCa).toHaveBeenCalledOnce();
});

test('an install with no device key runs no CA test', async () => {
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
  vi.mocked(getDeviceKey).mockResolvedValue(null);
  renderApp();

  await screen.findByRole('alert');
  expect(checkInCa).not.toHaveBeenCalled();
});
