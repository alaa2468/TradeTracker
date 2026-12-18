import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import type { AnalysisService } from '../analysisService';
import { AnalysisUnavailable } from '../analysisData';
import type { GoldHistoryService } from '../goldHistoryService';
import { parseAnalysisMarket } from '../../services/analysisContract';
import { EXCHANGES } from '../../services/markets';
import { FOREX_PAIRS } from '../../services/referenceMarkets';
import type { Config } from './config';
import { HttpError } from './errors';
import type { MarketService } from './services/marketService';

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

export function controllers(config: Config, market: MarketService, gold: GoldHistoryService, analysis: AnalysisService) {
  const analysisConfigured = Boolean(config.groqKey && config.accessCode);
  const accessHash = config.accessCode ? digest(`Bearer ${config.accessCode}`) : undefined;

  return {
    health(_request: Request, response: Response) {
      response.json({ service: 'TradeTrack Express', analysis: analysisConfigured ? 'configured' : 'configuration-required',
        goldHistory: config.goldKey ? 'configured' : 'configuration-required' });
    },
    async exchange(request: Request, response: Response) {
      const exchange = EXCHANGES.find(value => value === request.params.exchange);
      if (!exchange || Object.keys(request.query).length) throw new HttpError(400, 'Unsupported exchange or query.');
      response.json(await market.exchange(exchange));
    },
    async reference(request: Request, response: Response) {
      const pair = [...FOREX_PAIRS, 'XAU/USD' as const].find(value => value === request.query.pair);
      if (!pair || Object.keys(request.query).length !== 1) throw new HttpError(400, 'A supported pair is required.');
      response.json(await market.snapshot(pair));
    },
    async goldHistory(request: Request, response: Response) {
      if (Object.keys(request.query).length) throw new HttpError(400, 'Gold history takes no query parameters.');
      const { body, status, retry } = await gold.load();
      if ('error' in body) throw new HttpError(status, body.error, retry ? Date.now() + retry * 1000 : undefined);
      response.json(body);
    },
    authorizeAnalysis(request: Request, _response: Response, next: () => void) {
      if (!analysisConfigured || !accessHash) throw new HttpError(503, 'Analysis Unavailable: configure free-tier Groq and the demo access code in backend/.env.');
      if (!timingSafeEqual(digest(request.get('Authorization') ?? ''), accessHash)) {
        throw new HttpError(401, 'Analysis access code is incorrect. Enter the project demo code.');
      }
      if (!request.is('application/json')) throw new HttpError(415, 'JSON request required.');
      if (Object.keys(request.query).length) throw new HttpError(400, 'Analysis takes no query parameters.');
      next();
    },
    async analyze(request: Request, response: Response) {
      let selected;
      try { selected = parseAnalysisMarket(request.body); }
      catch { throw new HttpError(400, 'Unsupported market or invalid request.'); }
      try {
        response.json(await analysis.analyze(selected, config.groqKey!));
      } catch (error) {
        if (error instanceof AnalysisUnavailable) {
          throw new HttpError(error.status, `Analysis Unavailable: ${error.message}`, error.retryAt);
        }
        throw error;
      }
    },
  };
}
