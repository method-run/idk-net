// Duck DNS update client.
//
// Duck DNS (https://www.duckdns.org/) is a free dynamic-DNS service. After an
// admin claims a `<hostname>.duckdns.org` name on the site, this module is what
// keeps the DNS A record pointing at the current public IP.
//
// Protocol is dead simple: GET https://www.duckdns.org/update?domains=NAME&token=TOKEN[&ip=IP]
// → response body is plain text "OK" or "KO".
//
// Notes:
// - We pass `verbose=true` so the response is a four-line breakdown rather
//   than just "OK"/"KO". Cheap insurance for debugging without changing the
//   success-detection logic (the first line is still OK/KO).
// - The Duck DNS endpoint uses a real CA-validated TLS cert, so plain fetch()
//   is fine — no fingerprint pinning required here.

const DUCKDNS_DEFAULT_BASE = 'https://www.duckdns.org/update';

// 8s — Duck DNS replies are tiny, so anything over a couple seconds usually means
// the network is broken between us and them.
const DUCKDNS_TIMEOUT_MS = 8_000;

export interface DuckdnsUpdateOptions {
  hostname: string;
  token: string;
  /** When omitted, Duck DNS uses the source IP of the request (which is us). */
  ip?: string;
  /** Override for testing. Defaults to the real Duck DNS endpoint. */
  baseUrl?: string;
  /** AbortSignal to cancel the in-flight request, e.g. on gateway shutdown. */
  signal?: AbortSignal;
}

export interface DuckdnsUpdateResult {
  ok: boolean;
  /** First line of the response body — "OK" or "KO" if Duck DNS replied. */
  status: string;
  /** Full response text from the Duck DNS server (verbose mode includes IP info). */
  rawResponse: string;
}

/**
 * Send a single Duck DNS update request and return the parsed result.
 * Throws on transport errors (network down, timeout). Returns { ok: false } on
 * application-level failures (Duck DNS returns "KO" for bad token or hostname).
 *
 * @complexity O(1) plus one HTTPS round-trip
 */
export async function updateDuckdnsRecord(options: DuckdnsUpdateOptions): Promise<DuckdnsUpdateResult> {
  const params = new URLSearchParams({
    domains: options.hostname,
    token: options.token,
    verbose: 'true',
  });

  if (options.ip) {
    params.set('ip', options.ip);
  }

  const baseUrl = options.baseUrl ?? DUCKDNS_DEFAULT_BASE;
  const url = `${baseUrl}?${params.toString()}`;

  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), DUCKDNS_TIMEOUT_MS);

  // If caller passed a signal, abort our internal controller when theirs fires.
  options.signal?.addEventListener('abort', () => abortController.abort(), { once: true });

  try {
    const response = await fetch(url, { signal: abortController.signal });
    const rawResponse = await response.text();
    // Duck DNS returns the OK/KO on the first line in verbose mode.
    const status = rawResponse.split('\n')[0].trim();

    return {
      ok: status === 'OK',
      status,
      rawResponse,
    };
  } finally {
    clearTimeout(timeout);
  }
}
