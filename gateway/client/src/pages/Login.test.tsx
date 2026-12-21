// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { Login } from './Login.tsx';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/enroll">{children}</a>,
  useNavigate: () => vi.fn(),
}));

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

async function submitPassword(password: string) {
  render(<Login />);
  await userEvent.type(screen.getByLabelText('Password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

test('a wrong password says so', async () => {
  fetchMock.mockResolvedValueOnce(res({ error: 'Invalid password' }, false, 401));
  await submitPassword('wrong');
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid password');
});

test('too many attempts says how long to wait', async () => {
  fetchMock.mockResolvedValueOnce(res({ error: 'Too many attempts. Try again in 15 minutes.' }, false, 429));
  await submitPassword('wrong');
  expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts. Try again in 15 minutes.');
});

test('a refusal with no message falls back to the plain one', async () => {
  fetchMock.mockResolvedValueOnce({
    ok: false,
    status: 500,
    json: async () => {
      throw new Error('no body');
    },
  } as unknown as Response);
  await submitPassword('wrong');
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid password');
});
