export interface Config {
  // Server
  port: number;
  host: string;
  nodeEnv: 'development' | 'test' | 'production';

  // Storage
  databaseUrl: string;

  // Security
  /** Secret for signing internal JWTs (gateway → services) */
  jwtSecret: string;
  /** Secret for server-side operations (identity key derivation) */
  serverSecret?: string;
  /** Time window in seconds for signature validity (default: 300 = 5 minutes) */
  signatureTimeWindowSeconds: number;
  /** Directory containing service configs (default: 'config') */
  configDir: string;
}

/**
 * Load and validate configuration from environment variables.
 * Fails fast with descriptive errors - never run with invalid config.
 * @complexity O(1) - fixed number of env vars
 */
export function loadConfig(): Config {
  const config: Config = {
    port: parseInt(process.env.PORT || '3000', 10),
    host: process.env.HOST || '0.0.0.0',
    nodeEnv: parseNodeEnv(process.env.NODE_ENV),
    databaseUrl: requireEnv('DATABASE_URL'),
    jwtSecret: requireEnv('JWT_SECRET'),
    serverSecret: process.env.SERVER_SECRET,
    signatureTimeWindowSeconds: parseInt(process.env.SIGNATURE_TIME_WINDOW_SECONDS || '300', 10),
    configDir: process.env.CONFIG_DIR || 'config',
  };

  validate(config);
  return config;
}

function requireEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

function parseNodeEnv(value?: string): Config['nodeEnv'] {
  if (value === 'production') return 'production';
  if (value === 'test') return 'test';

  return 'development';
}

function validate(config: Config): void {
  if (config.port < 1 || config.port > 65535) {
    throw new Error(`Invalid PORT: ${config.port}`);
  }

  if (
    !config.databaseUrl.startsWith('postgres://') &&
    !config.databaseUrl.startsWith('postgresql://')
  ) {
    throw new Error('DATABASE_URL must be a PostgreSQL connection string');
  }

  if (config.signatureTimeWindowSeconds < 1 || config.signatureTimeWindowSeconds > 3600) {
    throw new Error(
      `Invalid SIGNATURE_TIME_WINDOW_SECONDS: ${config.signatureTimeWindowSeconds} (must be 1-3600)`
    );
  }
}
