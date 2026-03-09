import { createRouter, createRoute, createRootRoute } from '@tanstack/react-router';
import { RootLayout } from './RootLayout.tsx';
import { App } from './App.tsx';
import { PeerGuestbook } from './pages/PeerGuestbook.tsx';

const rootRoute = createRootRoute({
  component: RootLayout,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: App,
});

const peerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/peers/$hashDomain',
  component: PeerGuestbook,
});

const routeTree = rootRoute.addChildren([indexRoute, peerRoute]);

export const router = createRouter({
  routeTree,
  basepath: '/guestbook',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
