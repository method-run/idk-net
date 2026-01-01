import Fastify, { FastifyInstance } from 'fastify';
import healthRoutes from './routes/health';
import identityRoutes from './routes/identity';
import type { IdentityService } from '@/identity/identity';

export interface AppOptions {
  logger?: boolean;
  identityService?: IdentityService;
  endpoints?: string[];
}

/**
 * Create a new Fastify application instance.
 * Uses factory pattern for testability - each test gets fresh instance.
 */
export async function createApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? false,
  });

  // Register routes
  await app.register(healthRoutes);

  // Register identity routes if service is provided
  if (options.identityService) {
    await app.register(identityRoutes, {
      identityService: options.identityService,
      endpoints: options.endpoints ?? [],
    });
  }

  return app;
}
