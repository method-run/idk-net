import Fastify from 'fastify';

/** @complexity O(1) */
export function buildApp() {
  const app = Fastify();

  app.get('/', async () => {
    return { message: 'Hello from Guestbook' };
  });

  return app;
}
