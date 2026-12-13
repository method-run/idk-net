// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));

import { CaPanel, CaNotice } from './CaPanel.tsx';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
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
