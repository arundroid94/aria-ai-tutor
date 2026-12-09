// REST API routes. Each handler: (req, res, ctx) => void.
import { config, publicConfig } from '../services/config.js';
import { sendJson } from '../services/http.js';

const startedAt = Date.now();

export const apiRoutes = {
  'GET /api/health': (req, res) => {
    sendJson(res, 200, {
      status: 'ok',
      version: config.version,
      phase: config.phase,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      time: new Date().toISOString(),
    });
  },

  'GET /api/config': (req, res) => {
    sendJson(res, 200, publicConfig());
  },
};
