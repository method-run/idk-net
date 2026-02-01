import Fastify from 'fastify';
import proxy from '@fastify/http-proxy';
import fastifyStatic from '@fastify/static';

export interface GatewayOptions {
  guestbookUrl: string;
  staticDir: string;
}

/** @complexity O(1) */
export function buildApp(options: GatewayOptions) {
  const app = Fastify();

  app.register(fastifyStatic, {
    root: options.staticDir,
  });

  app.register(proxy, {
    upstream: options.guestbookUrl,
    prefix: '/guestbook',
  });

  return app;
}
