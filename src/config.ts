export interface Config {
  // Server
  port: number;
  host: string;
  nodeEnv: 'development' | 'test' | 'production';

  // Database
  databaseUrl: string;

  // Security (will grow in later epics)
  jwtSecret?: string;
  serverSecret?: string;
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
    jwtSecret: process.env.JWT_SECRET,
    serverSecret: process.env.SERVER_SECRET,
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

  if (!config.databaseUrl.startsWith('postgres://') && !config.databaseUrl.startsWith('postgresql://')) {
    throw new Error('DATABASE_URL must be a PostgreSQL connection string');
  }
}
