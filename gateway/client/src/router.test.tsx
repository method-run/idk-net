// @vitest-environment happy-dom
import { test, expect } from 'vitest';
import { createMemoryHistory, createRouter } from '@tanstack/react-router';
import { routeTree } from './router.tsx';

test('the old address of the Friends page, /peers, sends you to /friends', async () => {
  const router = createRouter({
    routeTree,
    basepath: '/admin',
    history: createMemoryHistory({ initialEntries: ['/admin/peers'] }),
  });

  await router.load();

  // The router gives the address without its basepath, /admin.

  expect(router.state.location.pathname).toBe('/friends');
});
