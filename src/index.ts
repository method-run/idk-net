import { loadConfig } from './config';
import { initDatabase, closeDatabase } from './db/client';
import { createIdentityService } from './identity/identity';
import { createTrustStoreService } from './trust-store';
import { createGateway, loadServiceConfigs } from './gateway';
import identityRoutes from './routes/identity';
import peerRoutes from './routes/peers';
export { VERSION } from './version';

/**
 * Application entry point - initializes services and starts the gateway.
 * Handles graceful shutdown on SIGTERM/SIGINT.
 *
 * @complexity O(initDatabase + createGateway)
 */
async function main() {
  const config = loadConfig();

  // Initialize database
  const db = initDatabase({ connectionString: config.databaseUrl });

  // Create services
  const identityService = createIdentityService(db, config.serverSecret!);
  const trustStore = createTrustStoreService(db);

  // Load external service configurations
  const services = await loadServiceConfigs(config.configDir);

  // Create gateway with auth, logging, and proxy capabilities
  const app = await createGateway({
    trustStore,
    jwtSecret: config.jwtSecret,
    logger: true,
    services,
  });

  // Mark identity routes as public before registering them
  app.addHook('onRoute', (routeOptions) => {
    if (
      routeOptions.path === '/identity' ||
      routeOptions.path === '/identity/contact-card'
    ) {
      routeOptions.config = {
        ...routeOptions.config,
        skipSignatureVerification: true,
        skipGatewayAuth: true,
      };
    }
  });

  // Register identity routes (public - no auth required for GET, private IP for POST)
  await app.register(identityRoutes, {
    identityService,
    trustStore,
    endpoints: [], // TODO: populate from config
  });

  // Register peer routes (requires owner authentication)
  await app.register(peerRoutes, { trustStore });

  const shutdown = async (signal: string) => {
    app.log.info(`Received ${signal}, shutting down...`);
    await app.close();
    await closeDatabase();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  await app.listen({ port: config.port, host: config.host });
}

main().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
