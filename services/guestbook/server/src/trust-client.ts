export interface TrustedPeer {
  id: string;
  nickname: string;
  publicKey: string;
  status: string;
}

export interface TrustClient {
  getPeerByPublicKey(publicKey: string): Promise<TrustedPeer | null>;
}

/**
 * Create a client to query the gateway's trust store.
 * Guestbook uses this to verify that a signing peer is trusted.
 * Used by the signature authentication middleware.
 *
 * @complexity O(1)
 */
export function createTrustClient(gatewayUrl: string): TrustClient {
  return {
    async getPeerByPublicKey(publicKey: string): Promise<TrustedPeer | null> {
      const response = await fetch(`${gatewayUrl}/internal/peers/${publicKey}`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!response.ok) {
        if (response.status === 404) {
          return null;
        }

        throw new Error(`Trust store lookup failed: ${response.status}`);
      }

      return response.json();
    },
  };
}
