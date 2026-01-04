import { readdir, readFile } from 'fs/promises';
import { join } from 'path';
import { parse as parseYaml } from 'yaml';
import picomatch from 'picomatch';

/**
 * Routing configuration for a service.
 */
export interface ServiceRouting {
  /** URL path prefix that routes to this service (e.g., "/hello-world") */
  pathPrefix: string;
  /** Internal URL where the service is running (e.g., "http://localhost:3001") */
  internalUrl: string;
  /** Whether requests require peer authentication */
  authRequired: boolean;
  /** Endpoints that bypass authentication (e.g., "GET /hello-world/health") */
  publicEndpoints: string[];
}

/**
 * Complete configuration for an external service.
 */
export interface ServiceConfig {
  /** Service identifier (directory name) */
  name: string;
  /** Human-readable description */
  description?: string;
  /** Routing configuration */
  routing: ServiceRouting;
}

/**
 * Raw YAML structure before validation.
 */
interface RawServiceConfig {
  name?: string;
  description?: string;
  routing?: {
    path_prefix?: string;
    internal_url?: string;
    auth_required?: boolean;
    public_endpoints?: string[];
  };
}

/**
 * Validate and transform raw YAML config into typed ServiceConfig.
 * Throws descriptive errors for missing or invalid fields.
 *
 * @complexity O(n) where n is public_endpoints length
 */
function validateServiceConfig(raw: RawServiceConfig, dirName: string): ServiceConfig {
  const name = raw.name ?? dirName;

  if (!raw.routing) {
    throw new Error(`Service "${name}": missing "routing" section`);
  }

  if (!raw.routing.path_prefix) {
    throw new Error(`Service "${name}": missing "routing.path_prefix"`);
  }

  if (!raw.routing.internal_url) {
    throw new Error(`Service "${name}": missing "routing.internal_url"`);
  }

  // Validate URL format
  try {
    new URL(raw.routing.internal_url);
  } catch {
    throw new Error(`Service "${name}": invalid "routing.internal_url" - must be a valid URL`);
  }

  // Validate path prefix format
  if (!raw.routing.path_prefix.startsWith('/')) {
    throw new Error(`Service "${name}": "routing.path_prefix" must start with /`);
  }

  return {
    name,
    description: raw.description,
    routing: {
      pathPrefix: raw.routing.path_prefix,
      internalUrl: raw.routing.internal_url,
      authRequired: raw.routing.auth_required ?? true,
      publicEndpoints: raw.routing.public_endpoints ?? [],
    },
  };
}

/**
 * Load all service configurations from the config directory.
 * Reads YAML files from each subdirectory of the services path.
 *
 * @complexity O(n) where n is number of services
 */
export async function loadServiceConfigs(configDir: string): Promise<ServiceConfig[]> {
  const servicesDir = join(configDir, 'services');
  const configs: ServiceConfig[] = [];

  let entries;

  try {
    entries = await readdir(servicesDir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      // No services directory - return empty list
      return [];
    }

    throw err;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    const configPath = join(servicesDir, entry.name, 'config.yaml');

    try {
      const content = await readFile(configPath, 'utf-8');
      const raw = parseYaml(content) as RawServiceConfig;
      const config = validateServiceConfig(raw, entry.name);
      configs.push(config);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        // No config.yaml in this directory - skip
        continue;
      }

      throw err;
    }
  }

  return configs;
}

/**
 * Check if a request path matches a public endpoint pattern.
 * Pattern format: "METHOD /path" (e.g., "GET /hello-world/health")
 * Supports glob wildcards: "GET /docs/*" matches any path under /docs/
 *
 * @complexity O(n) where n is number of public endpoints
 */
export function isPublicEndpoint(
  method: string,
  path: string,
  publicEndpoints: string[]
): boolean {
  const pathWithoutQuery = path.split('?')[0];
  const requestPattern = `${method.toUpperCase()} ${pathWithoutQuery}`;

  return publicEndpoints.some((pattern) => {
    if (pattern.includes('*')) {
      return picomatch.isMatch(requestPattern, pattern);
    }

    return pattern === requestPattern;
  });
}

/**
 * Find the service config that matches a request path.
 * Returns null if no service matches the path prefix.
 *
 * @complexity O(n) where n is number of services
 */
export function findServiceForPath(
  path: string,
  services: ServiceConfig[]
): ServiceConfig | null {
  // Sort by path prefix length (longest first) to match most specific
  const sorted = [...services].sort(
    (a, b) => b.routing.pathPrefix.length - a.routing.pathPrefix.length
  );

  for (const service of sorted) {
    if (path.startsWith(service.routing.pathPrefix)) {
      return service;
    }
  }

  return null;
}
