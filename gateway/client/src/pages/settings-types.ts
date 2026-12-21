/** The node's identity, as `GET /identity` gives it to Settings. */
export interface Identity {
  nickname: string;
  publicKey: string;
  nodeUrl: string | null;
  contactCard: { endpoints: string[] };
}

/** The Duck DNS names and their last updates, as `GET /identity/duckdns` gives them. */
export interface DuckdnsStatus {
  hostname: string;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  admin: { hostname: string; ip: string | null; lastSuccessAt: string | null; lastError: string | null } | null;
}
