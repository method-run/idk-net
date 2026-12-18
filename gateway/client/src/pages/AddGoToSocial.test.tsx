// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

const navigate = vi.fn();

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
  useNavigate: () => navigate,
}));

import { AddGoToSocial } from './AddGoToSocial.tsx';

const fetchMock = vi.fn();
const INFO = { hashDomain: 'abcd1234', lanIp: null, appsNetwork: 'idk-apps', gatewayIp: '10.10.100.10', appsPort: 443 };

function res(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body } as Response;
}

beforeEach(() => {
  navigate.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('shows the permanent name and the name rules, and opens the setup page after Save', async () => {
  fetchMock.mockResolvedValueOnce(res(INFO));
  fetchMock.mockResolvedValueOnce(res({}, 201));
  render(<AddGoToSocial />);

  expect(await screen.findByText('social.abcd1234.idknet')).toBeInTheDocument();
  expect(screen.getByLabelText('Service name')).toHaveAccessibleDescription(/lower-case letters, digits, and hyphens/);

  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ name: 'social' });
  expect(navigate).toHaveBeenCalledWith({ to: '/services/$name/setup', params: { name: 'social' } });
});

test("shows the node's message when the name is taken", async () => {
  fetchMock.mockResolvedValueOnce(res(INFO));
  fetchMock.mockResolvedValueOnce(
    res({ error: "The name 'social' or 'social-web' is taken. Pick another name." }, 409),
  );
  render(<AddGoToSocial />);
  await screen.findByText('social.abcd1234.idknet');

  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('is taken');
  expect(navigate).not.toHaveBeenCalled();
});

test('Save is off when the node has no apps network', async () => {
  fetchMock.mockResolvedValueOnce(res({ ...INFO, appsNetwork: null, gatewayIp: null }));
  render(<AddGoToSocial />);

  expect(await screen.findByRole('alert')).toHaveTextContent('no apps network');
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
});
