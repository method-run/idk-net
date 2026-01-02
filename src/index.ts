import { createApp } from './app';
import { loadConfig } from './config';
import { initDatabase, closeDatabase } from './db/client';
import { createIdentityService } from './identity/identity';
export { VERSION } from './version';

/**
 * Application entry point - initializes services and starts the server.
 * Handles graceful shutdown on SIGTERM/SIGINT.
 *
 * @complexity O(initDatabase + createApp)
 */
async function main() {
  const config = loadConfig();

  // Initialize database
  const db = initDatabase({ connectionString: config.databaseUrl });

  // Create identity service
  const identityService = createIdentityService(db, config.serverSecret!);

  // Create app with all services
  const app = await createApp({
    logger: true,
    identityService,
    endpoints: [], // TODO: populate from config
  });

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
