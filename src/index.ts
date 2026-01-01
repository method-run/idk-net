import { createApp } from './app';
export { VERSION } from './version';

async function main() {
  const app = await createApp({ logger: true });

  const shutdown = async (signal: string) => {
    app.log.info(`Received ${signal}, shutting down...`);
    await app.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  const port = parseInt(process.env.PORT || '3000', 10);
  await app.listen({ port, host: '0.0.0.0' });
}

main().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
