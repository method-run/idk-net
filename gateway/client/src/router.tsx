import { createRouter, createRoute, createRootRoute, redirect } from '@tanstack/react-router';
import { App } from './App.tsx';
import { Home } from './pages/Home.tsx';
import { Services } from './pages/Services.tsx';
import { Peers } from './pages/Peers.tsx';
import { Settings } from './pages/Settings.tsx';
import { Login } from './pages/Login.tsx';
import { Setup } from './pages/Setup.tsx';
import { EnrollDevice } from './pages/EnrollDevice.tsx';
import { AddGoToSocial } from './pages/AddGoToSocial.tsx';
import { GoToSocialSetup } from './pages/GoToSocialSetup.tsx';

const rootRoute = createRootRoute({ component: App });

const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: Home });
const servicesRoute = createRoute({ getParentRoute: () => rootRoute, path: '/services', component: Services });
const addGoToSocialRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/services/add/gotosocial',
  component: AddGoToSocial,
});
const goToSocialSetupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/services/$name/setup',
  component: GoToSocialSetup,
});
// The page says "Friends". The code says "peers".
const friendsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/friends', component: Peers });
// The address of the Friends page before its name changed. A saved link still opens the page.
const peersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/peers',
  beforeLoad: () => {
    throw redirect({ to: '/friends' });
  },
});
const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: '/settings', component: Settings });
const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: '/login', component: Login });
const setupRoute = createRoute({ getParentRoute: () => rootRoute, path: '/setup', component: Setup });
const enrollRoute = createRoute({ getParentRoute: () => rootRoute, path: '/enroll', component: EnrollDevice });

export const routeTree = rootRoute.addChildren([
  homeRoute,
  servicesRoute,
  addGoToSocialRoute,
  goToSocialSetupRoute,
  friendsRoute,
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
