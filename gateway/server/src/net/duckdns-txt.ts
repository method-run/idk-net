// Duck DNS TXT record helper.
//
// Used during ACME DNS-01 challenges to prove control over a duckdns.org
// hostname. Duck DNS lets you set an arbitrary TXT record at
// _acme-challenge.<hostname>.duckdns.org by passing `txt=<value>` to the
// same /update endpoint the A-record updater uses.
//
// Protocol shape mirrors the A-record update: GET https://www.duckdns.org/update?
// domains=NAME&token=TOKEN&txt=VALUE[&clear=true]
// Response is plain text "OK" or "KO" (first line in verbose mode).

const DUCKDNS_DEFAULT_BASE = 'https://www.duckdns.org/update';

// 8s matches the A-record updater. Duck DNS replies are tiny; longer means
// the network is broken between us and them.
const DUCKDNS_TIMEOUT_MS = 8_000;

export interface DuckdnsTxtOptions {
  hostname: string;
  token: string;
  /** Override for testing. Defaults to the real Duck DNS endpoint. */
  baseUrl?: string;
  signal?: AbortSignal;
}

export interface DuckdnsTxtResult {
  ok: boolean;
  status: string;
  rawResponse: string;
}

/**
 * Set the TXT record at _acme-challenge.<hostname>.duckdns.org to `value`.
 * Used by the ACME DNS-01 challenge solver during Let's Encrypt issuance.
 *
 * @complexity O(1) plus one HTTPS round-trip
 */
export async function setDuckdnsTxt(
  options: DuckdnsTxtOptions & { value: string },
): Promise<DuckdnsTxtResult> {
  return _send(options.hostname, options.token, { txt: options.value }, options.baseUrl, options.signal);
}

/**
 * Clear the TXT record at _acme-challenge.<hostname>.duckdns.org. Best-effort
 * cleanup after the ACME challenge completes; failures are non-fatal because
 * the next challenge will overwrite whatever's left.
 *
 * @complexity O(1) plus one HTTPS round-trip
 */
export async function clearDuckdnsTxt(options: DuckdnsTxtOptions): Promise<DuckdnsTxtResult> {
  return _send(options.hostname, options.token, { txt: '', clear: 'true' }, options.baseUrl, options.signal);
}

async function _send(
  hostname: string,
  token: string,
  extra: Record<string, string>,
  baseUrl: string | undefined,
  callerSignal: AbortSignal | undefined,
): Promise<DuckdnsTxtResult> {
  const params = new URLSearchParams({
    domains: hostname,
    token,
    verbose: 'true',
    ...extra,
  });
  const url = `${baseUrl ?? DUCKDNS_DEFAULT_BASE}?${params.toString()}`;

  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), DUCKDNS_TIMEOUT_MS);
  callerSignal?.addEventListener('abort', () => abortController.abort(), { once: true });

  try {
    const response = await fetch(url, { signal: abortController.signal });
    const rawResponse = await response.text();
    const status = rawResponse.split('\n')[0].trim();

    return { ok: status === 'OK', status, rawResponse };
  } finally {
    clearTimeout(timeout);
  }
}
