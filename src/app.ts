import Fastify, { FastifyInstance } from 'fastify';
import healthRoutes from './routes/health';
import identityRoutes from './routes/identity';
import type { IdentityService } from '@/identity/identity';
import type { TrustStoreService } from '@/trust-store';

export interface AppOptions {
  logger?: boolean;
  identityService?: IdentityService;
  trustStore?: TrustStoreService;
  endpoints?: string[];
}

/**
 * Create a new Fastify application instance with configured routes.
 * Factory pattern enables isolated testing - each test gets a fresh server.
 * @complexity O(routeCount) - registers routes sequentially
 */
export async function createApp(options: AppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? false,
  });

  // Register routes
  await app.register(healthRoutes);

  // Register identity routes if both identity service and trust store are provided
  if (options.identityService && options.trustStore) {
    await app.register(identityRoutes, {
      identityService: options.identityService,
      trustStore: options.trustStore,
      endpoints: options.endpoints ?? [],
    });
  }

  return app;
}
