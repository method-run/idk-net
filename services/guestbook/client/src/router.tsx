import { createRouter, createRoute, createRootRoute } from '@tanstack/react-router';
import { RootLayout } from './RootLayout.tsx';
import { App } from './App.tsx';

const rootRoute = createRootRoute({
  component: RootLayout,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: App,
});

const routeTree = rootRoute.addChildren([indexRoute]);

export const router = createRouter({
  routeTree,
  basepath: '/guestbook',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
