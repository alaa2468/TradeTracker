import type { HistoryStorage } from '../historyCache';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import type { controllers } from './controllers';
import { HttpError } from './errors';

export function apiRoutes(actions: ReturnType<typeof controllers>, storage: HistoryStorage) {
  const router = express.Router();
  router.use(rateLimit({ windowMs: 60000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Too many requests. Retry shortly.' } }));
  router.get('/ready', async (_request, response) => {
    try {
      await storage.get('quota');
      response.sendStatus(204);
    } catch {
      response.sendStatus(503);
    }
  });
  router.get('/health', actions.health);
  router.get('/v1/markets/crypto/:exchange', actions.exchange);
  router.get('/v1/markets/reference', actions.reference);
  router.get('/v1/gold/history', actions.goldHistory);
  router.post('/v1/analysis', rateLimit({ windowMs: 60000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Too many analysis requests. Retry shortly.' } }),
  actions.authorizeAnalysis, express.json({ limit: 1024, inflate: false }), actions.analyze);
  router.all('/v1/analysis', (_request, response) => {
    response.set('Allow', 'POST');
    throw new HttpError(405, 'POST required.');
  });
  return router;
}
