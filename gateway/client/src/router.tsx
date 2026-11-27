import { createRouter, createRoute, createRootRoute } from '@tanstack/react-router';
import { App } from './App.tsx';
import { Home } from './pages/Home.tsx';
import { Services } from './pages/Services.tsx';
import { Peers } from './pages/Peers.tsx';
import { Settings } from './pages/Settings.tsx';
import { Login } from './pages/Login.tsx';
import { Setup } from './pages/Setup.tsx';
import { EnrollDevice } from './pages/EnrollDevice.tsx';

const rootRoute = createRootRoute({ component: App });

const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: Home });
const servicesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/services', component: Services });
const peersRoute = createRoute({ getParentRoute: () => rootRoute, path: '/peers', component: Peers });
const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/settings', component: Settings });
const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: '/login', component: Login });
const setupRoute = createRoute({ getParentRoute: () => rootRoute, path: '/setup', component: Setup });
const enrollRoute = createRoute({ getParentRoute: () => rootRoute, path: '/enroll', component: EnrollDevice });

const routeTree = rootRoute.addChildren([
  homeRoute,
  servicesRoute,
  peersRoute,
  settingsRoute,
  loginRoute,
  setupRoute,
  enrollRoute,
]);

export const router = createRouter({ routeTree, basepath: '/admin' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
