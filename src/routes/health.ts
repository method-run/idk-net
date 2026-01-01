import { FastifyPluginAsync } from 'fastify';
import { VERSION } from '../version';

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
