// @vitest-environment happy-dom
import { test, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThisDevice } from './ThisDevice.tsx';
import { idbGet, idbDelete } from '../lib/idb.ts';

beforeEach(async () => {
  await idbDelete('config', 'gateway-url');
});

test('shows the passed-in public endpoint as the default when nothing is stored', async () => {
  render(<ThisDevice defaultUrl="https://node.example:8443" />);
  const input = await screen.findByLabelText('Home address');
  expect(input).toHaveValue('https://node.example:8443');
});

test('editing + saving persists the new gateway URL and confirms', async () => {
  render(<ThisDevice defaultUrl="https://node.example:8443" />);
  const input = await screen.findByLabelText('Home address');

  await userEvent.clear(input);
  await userEvent.type(input, 'https://moved.example:8443');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  expect(await screen.findByRole('status')).toHaveTextContent('Saved');
  expect(await idbGet('config', 'gateway-url')).toBe('https://moved.example:8443');
});

test('a previously-saved URL wins over the default (survives the gateway moving)', async () => {
  await idbDelete('config', 'gateway-url');
  const { unmount } = render(<ThisDevice defaultUrl="https://first.example:8443" />);
  const input = await screen.findByLabelText('Home address');
  await userEvent.clear(input);
  await userEvent.type(input, 'https://saved.example:8443');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByRole('status');
  unmount();

  // Re-mount with a DIFFERENT default: the stored value should load, not the default.
  render(<ThisDevice defaultUrl="https://a-different-default.example:8443" />);
  expect(await screen.findByLabelText('Home address')).toHaveValue('https://saved.example:8443');
});
