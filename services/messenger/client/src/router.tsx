import { createRouter, createRoute, createRootRoute, type RouterHistory } from '@tanstack/react-router';
import { RootLayout } from './RootLayout.tsx';
import { PickFriend } from './pages/PickFriend.tsx';
import { ConversationPage } from './pages/Conversation.tsx';

const rootRoute = createRootRoute({
  component: RootLayout,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: PickFriend,
});

const chatRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/chat/$hashDomain',
  component: ConversationPage,
});

const routeTree = rootRoute.addChildren([indexRoute, chatRoute]);

/**
 * Build the messenger's router. Tests pass a memory history.
 *
 * @complexity O(1)
 */
export function createAppRouter(history?: RouterHistory) {
  return createRouter({ routeTree, basepath: '/messenger', history });
}

export const router = createAppRouter();

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
