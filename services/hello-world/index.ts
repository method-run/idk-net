import { createHelloWorldApp } from './app';

const PORT = parseInt(process.env.PORT ?? '3001', 10);
const JWT_SECRET = process.env.JWT_SECRET ?? 'dev-jwt-secret-for-testing';

async function main() {
  const app = await createHelloWorldApp({ jwtSecret: JWT_SECRET });

  app.listen({ port: PORT, host: '0.0.0.0' }, (err, address) => {
    if (err) {
      console.error('Failed to start hello-world service:', err);
      process.exit(1);
    }
    console.log(`Hello-world service listening at ${address}`);
  });
}

main();
