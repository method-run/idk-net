import { signRequest } from './signing';
import { canonicalJson } from './hash';

/**
 * Options for creating a signed HTTP client.
 */
export interface SignedClientOptions {
  /** Ed25519 private key (64 bytes: seed + public key) */
  privateKey: Uint8Array;
  /** Formatted public key string ("ed25519:...") */
  publicKey: string;
  /** Base URL to prepend to relative paths (optional) */
  baseUrl?: string;
}

/**
 * Response from a signed HTTP request.
 */
export interface SignedClientResponse<T = unknown> {
  /** HTTP status code */
  status: number;
  /** Response headers */
  headers: Headers;
  /** Parsed JSON body (if response was JSON) */
  data: T;
  /** Whether the request was successful (2xx status) */
  ok: boolean;
}

/**
 * HTTP client that automatically signs all requests.
 */
export interface SignedClient {
  /**
   * Make a GET request.
   * @param url - URL or path to request
   */
  get<T = unknown>(url: string): Promise<SignedClientResponse<T>>;

  /**
   * Make a POST request with JSON body.
   * @param url - URL or path to request
   * @param body - Request body (will be serialized as canonical JSON)
   */
  post<T = unknown>(url: string, body: unknown): Promise<SignedClientResponse<T>>;

  /**
   * Make a PUT request with JSON body.
   * @param url - URL or path to request
   * @param body - Request body (will be serialized as canonical JSON)
   */
  put<T = unknown>(url: string, body: unknown): Promise<SignedClientResponse<T>>;

  /**
   * Make a DELETE request.
   * @param url - URL or path to request
   */
  delete<T = unknown>(url: string): Promise<SignedClientResponse<T>>;
}

/**
 * Create an HTTP client that automatically signs all requests.
 * Handles signing and canonical JSON serialization for peer-to-peer communication.
 *
 * @complexity O(1) for client creation; O(n) per request where n is body length
 */
export function createSignedClient(options: SignedClientOptions): SignedClient {
  const { privateKey, publicKey, baseUrl } = options;

  async function request<T>(
    method: string,
    url: string,
    body: unknown | null
  ): Promise<SignedClientResponse<T>> {
    const fullUrl = baseUrl && !url.startsWith('http') ? `${baseUrl}${url}` : url;
    const urlObj = new URL(fullUrl);
    const path = urlObj.pathname + urlObj.search;
    let bodyString: string | null = null;

    if (body !== null && body !== undefined) {
      bodyString = canonicalJson(body);
    }

    const signedHeaders = await signRequest(method, path, bodyString, privateKey, publicKey);
    const headers: HeadersInit = {
      ...signedHeaders,
    };

    if (bodyString !== null) {
      headers['Content-Type'] = 'application/json';
    }

    const response = await fetch(fullUrl, {
      method,
      headers,
      body: bodyString,
    });

    let data: T;
    const contentType = response.headers.get('content-type');

    if (contentType?.includes('application/json')) {
      data = (await response.json()) as T;
    } else {
      data = (await response.text()) as unknown as T;
    }

    return {
      status: response.status,
      headers: response.headers,
      data,
      ok: response.ok,
    };
  }

  return {
    get: <T>(url: string) => request<T>('GET', url, null),
    post: <T>(url: string, body: unknown) => request<T>('POST', url, body),
    put: <T>(url: string, body: unknown) => request<T>('PUT', url, body),
    delete: <T>(url: string) => request<T>('DELETE', url, null),
  };
}
