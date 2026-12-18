// The rules for a service's name, shared by the generic services routes and the app
// setup routes (apps/).

/** The longest service name. */
export const NAME_MAX_LENGTH = 31;

// A service name becomes a top-level path prefix (/<name>/) on both doors, so it must
// be one safe path segment and must not shadow a gateway route. Keep RESERVED_NAMES in
// step with the top-level prefixes that buildPeerApp and buildAdminApp register.
export const NAME_PATTERN = new RegExp(`^[a-z][a-z0-9-]{0,${NAME_MAX_LENGTH - 1}}$`);

export const RESERVED_NAMES: ReadonlySet<string> = new Set([
  // Calls between nodes use `node.<hash>.idknet` (NODE_LABEL in proxy/idknet-host.ts).
  'node',
  'admin',
  'auth',
  'identity',
  'peers',
  'internal',
  'peer-rpc',
  'device-rpc',
  'services',
  'enroll',
  'info',
]);

/**
 * A `host` service's name is a DNS label in `<name>.<hash>.idknet`, so it can not end
 * with a hyphen.
 */
export const HOST_LABEL_PATTERN = /^[a-z]([a-z0-9-]*[a-z0-9])?$/;
