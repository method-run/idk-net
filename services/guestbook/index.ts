import { createGuestbookApp } from './app';

const PORT = parseInt(process.env.PORT ?? '3002', 10);
const JWT_SECRET = process.env.JWT_SECRET ?? 'dev-jwt-secret-for-testing';
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://idk:idk@localhost:5432/idk_net';

async function main() {
  const app = await createGuestbookApp({ jwtSecret: JWT_SECRET, databaseUrl: DATABASE_URL });

  app.listen({ port: PORT, host: '0.0.0.0' }, (err, address) => {
    if (err) {
      console.error('Failed to start guestbook service:', err);
      process.exit(1);
    }

    console.log(`Guestbook service listening at ${address}`);
  });
}

main();
