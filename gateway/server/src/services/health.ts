import http from 'node:http';
import https from 'node:https';

// How long the "is the app up" check waits for an answer.
const HEALTH_TIMEOUT_MS = 2000;

// Some apps refuse a request with no User-Agent (GoToSocial answers 418), so the check
// names itself, and gets the answer a browser gets.
const HEALTH_USER_AGENT = 'idk-net-gateway';

// An answer at or above this status means the app is not up.
const FIRST_SERVER_ERROR_STATUS = 500;

/**
 * Ask a service if it is up: any HTTP answer below 500 to `GET /` within 2 seconds
 * counts. Used by the setup page, which asks every few seconds until the app answers.
 *
 * @complexity O(1)
 */
export function isServiceUp(upstreamUrl: string): Promise<boolean> {
  return new Promise((resolve) => {
    let url: URL;

    try {
      url = new URL('/', upstreamUrl);
    } catch {
      resolve(false);
      return;
    }

    const client = url.protocol === 'https:' ? https : http;
    const options = { timeout: HEALTH_TIMEOUT_MS, headers: { 'user-agent': HEALTH_USER_AGENT } };
    const req = client.get(url, options, (res) => {
      res.resume();
      resolve((res.statusCode ?? FIRST_SERVER_ERROR_STATUS) < FIRST_SERVER_ERROR_STATUS);
    });

    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}
