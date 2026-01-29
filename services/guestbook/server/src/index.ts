import { buildApp } from './app.js';

const GUESTBOOK_PORT = parseInt(process.env.GUESTBOOK_PORT || '3001', 10);
const HOST = '0.0.0.0';

const app = buildApp();

app.listen({ port: GUESTBOOK_PORT, host: HOST }, (err, address) => {
  if (err) {
    app.log.error(err);
    process.exit(1);
  }

  console.log(`Guestbook listening at ${address}`);
});
