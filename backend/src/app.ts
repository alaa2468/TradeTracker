import express from 'express';
import cors from 'cors';
import { performance } from 'node:perf_hooks';
import { AnalysisService } from '../analysisService';
import { GoldHistoryService } from '../goldHistoryService';
import type { HistoryStorage } from '../historyCache';
import type { Config } from './config';
import { controllers } from './controllers';
import { errorHandler, HttpError } from './errors';
import { apiRoutes } from './routes';
import { MarketService } from './services/marketService';

export function createApp(config: Config, storage: HistoryStorage, fetcher = fetch, log = console.info) {
  const app = express();
  const gold = new GoldHistoryService(storage, config.goldKey, fetcher);
  const actions = controllers(config, new MarketService(gold, fetcher), gold, new AnalysisService(storage, fetcher));

  if (config.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((request, response, next) => {
    const start = performance.now();
    response.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.on('finish', () => log(JSON.stringify({
      method: request.method, route: request.route?.path ?? 'unmatched',
      status: response.statusCode, ms: Math.round(performance.now() - start),
    })));
    next();
  });
  app.use(cors({ origin: config.corsOrigins, methods: ['GET', 'POST'], allowedHeaders: ['Authorization', 'Content-Type'],
    exposedHeaders: ['Retry-After'] }));
  app.use(apiRoutes(actions, storage));
  app.use(() => { throw new HttpError(404, 'Not found.'); });
  app.use(errorHandler);
  return app;
}
