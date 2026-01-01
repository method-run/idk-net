import { FastifyPluginAsync } from 'fastify';
import { VERSION } from '../version';

/**
 * Health check routes for monitoring and load balancer probes.
 * Returns server status without authentication - safe for public access.
 * @complexity O(1)
 */
const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get('/health', async () => {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      version: VERSION,
    };
  });
};

export default healthRoutes;
