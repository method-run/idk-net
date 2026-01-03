import Fastify, { FastifyInstance, FastifyReply } from 'fastify';
import jwt from '@fastify/jwt';

export interface HelloWorldAppOptions {
  /** JWT secret shared with gateway for verification */
  jwtSecret: string;
}

/**
 * JWT payload structure from gateway.
 */
interface GatewayJwtPayload {
  peer: string;
  publicKey: string;
  service: string;
  iat: number;
  exp: number;
}

const _ERROR_MISSING_TOKEN = Symbol('MISSING_TOKEN');
const _ERROR_INVALID_TOKEN = Symbol('INVALID_TOKEN');
const _ERROR_TOKEN_EXPIRED = Symbol('TOKEN_EXPIRED');
const _ERROR_INTERNAL_SERVER_ERROR = Symbol('INTERNAL_SERVER_ERROR');

const _ERROR_BY_SYMBOL = {
  [_ERROR_MISSING_TOKEN]: {
    code: 'MISSING_TOKEN',
    message: 'Missing JWT from gateway',
    status: 401,
  },
  [_ERROR_INVALID_TOKEN]: {
    code: 'INVALID_TOKEN',
    message: 'Invalid or tampered JWT',
    status: 401,
  },
  [_ERROR_TOKEN_EXPIRED]: { code: 'TOKEN_EXPIRED', message: 'JWT has expired', status: 401 },
  [_ERROR_INTERNAL_SERVER_ERROR]: {
    code: 'INTERNAL_SERVER_ERROR',
    message: 'Internal server error',
    status: 500,
  },
} as const;

export async function createHelloWorldApp(options: HelloWorldAppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });

  await app.register(jwt, {
    secret: options.jwtSecret,
  });

  app.get('/hello', async (request, reply) => {
    const authHeader = request.headers.authorization;

    if (!_authHeaderHasBearer(authHeader)) {
      return _sendErrorReply(reply, _ERROR_MISSING_TOKEN);
    }

    try {
      const payload = (await request.jwtVerify()) as GatewayJwtPayload;
      return _makeResponse(payload);
    } catch (err) {
      const error = err as Error;

      if (_isExpirationErrorMessage(error.message)) {
        return _sendErrorReply(reply, _ERROR_TOKEN_EXPIRED);
      }

      return _sendErrorReply(reply, _ERROR_INVALID_TOKEN);
    }
  });

  app.get('/health', async () => {
    return { status: 'ok', service: 'hello-world' };
  });

  return app;
}

/**
 * @complexity O(1)
 */
function _authHeaderHasBearer(authHeader: string | undefined): boolean {
  return authHeader?.startsWith('Bearer ') ?? false;
}

/**
 * Used to distinguish expired tokens from invalid/tampered ones.
 *
 * @complexity O(n) where n is message length
 */
function _isExpirationErrorMessage(errorMessage: Error['message']): boolean {
  return errorMessage.includes('expired');
}

/**
 * Send a standardized error response using the error symbol map.
 * Falls back to INTERNAL_SERVER_ERROR for unknown symbols.
 *
 * @complexity O(1)
 */
function _sendErrorReply(reply: FastifyReply, errorSymbol: symbol) {
  const error = _ERROR_BY_SYMBOL[errorSymbol] ?? _ERROR_BY_SYMBOL[_ERROR_INTERNAL_SERVER_ERROR];

  return reply.status(error.status).send({ error: { code: error.code, message: error.message } });
}

/**
 * Build the /hello endpoint success response.
 *
 * @complexity O(1)
 */
function _makeResponse({ peer, publicKey }: Pick<GatewayJwtPayload, 'peer' | 'publicKey'>) {
  return {
    message: 'Hello, world!',
    peer,
    publicKey,
  };
}
