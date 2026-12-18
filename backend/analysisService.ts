import { parseAnalysisProposal, type AnalysisMarket, type AnalysisProposal } from '../services/analysisContract';
import { calculateIndicators } from '../utils/indicators';
import { AnalysisUnavailable } from './analysisData';
import { cachedAnalysisData, type HistoryStorage } from './historyCache';
import { verifyExplanation } from './explanationValidation';
import { AI_MODEL, analyzeWithModel } from './aiProvider';

// One analysis at a time protects the shared model quota. Failed model calls
// count against that quota, while history failures have their own cooldown.
export class AnalysisService {
  private busy = false;

  constructor(private storage: HistoryStorage, private fetcher: typeof fetch = (...args) => fetch(...args)) {}

  async analyze(market: AnalysisMarket, apiKey: string): Promise<{ proposal: AnalysisProposal; cached: boolean }> {
    if (this.busy) throw new AnalysisUnavailable('An analysis is already running. Retry shortly.', 429, Date.now() + 60000);
    this.busy = true;
    try {
      const now = Date.now();
      if (market.source === 'gold') throw new AnalysisUnavailable('Gold Analysis Unavailable: the current free daily-average history has insufficient observations. No indicators or AI proposal were invented.');
      const cacheKey = `proposal:${market.source}:${market.pair}`;
      const cached = await this.storage.get<AnalysisProposal>(cacheKey);
      if (cached) {
        try {
          const parsed = parseAnalysisProposal(cached, market, now);
          const checked = verifyExplanation(parsed, parsed.indicators);
          if (checked !== parsed) await this.storage.put(cacheKey, checked);
          return { proposal: checked, cached: true };
        }
        catch { /* Expired/corrupt caches never authorize an AI fallback. */ }
      }
      const quota = await this.storage.get<{ date: string; calls: number; nextAttempt: number }>('quota');
      if (quota && quota.nextAttempt > now) throw new AnalysisUnavailable('Shared demo cooldown. Please wait before analyzing another market.', 429, quota.nextAttempt);
      const day = new Date(now).toISOString().slice(0, 10), calls = quota?.date === day ? quota.calls : 0;
      if (calls >= 20) throw new AnalysisUnavailable('The demo’s 20-call daily AI allowance is exhausted. No paid fallback is available.', 429, (Math.floor(now / 86400000) + 1) * 86400000);
      // History failures have their own durable provider cooldowns. They must not
      // extend Groq's shared cooldown and disable unrelated, healthy markets.
      const data = await cachedAnalysisData(this.storage, market, this.fetcher, now), indicators = calculateIndicators(data.values);
      // Reserve the model quota BEFORE calling Groq, including failed model calls.
      const reservedAt = Date.now();
      const date = new Date(reservedAt).toISOString().slice(0, 10);
      const reservation = { date, calls: (date === day ? calls : 0) + 1, nextAttempt: reservedAt + 60000 };
      await this.storage.put('quota', reservation);
      let model: Awaited<ReturnType<typeof analyzeWithModel>>;
      try { model = await analyzeWithModel(data, indicators, apiKey, this.fetcher); }
      catch (error) {
        if (error instanceof AnalysisUnavailable && error.retryAt) {
          await this.storage.put('quota', { ...reservation, nextAttempt: Math.max(reservation.nextAttempt, error.retryAt) });
        }
        throw error;
      }
      const generatedAt = Date.now();
      const proposal: AnalysisProposal = { ...model.proposal, version: 1, market, provider: 'Groq', model: AI_MODEL, providerRequestId: model.requestId,
        generatedAt, expiresAt: Math.min(generatedAt + (data.interval === '1h' ? 15 * 60000 : 3600000), data.dataAsOf + (data.interval === '1h' ? 2 * 3600000 : 5 * 86400000)),
        dataAsOf: data.dataAsOf, fetchedAt: data.fetchedAt, interval: data.interval, observationKind: data.observationKind,
        ...(data.derivedFrom ? { derivedFrom: data.derivedFrom } : {}), observations: data.values.length,
        lastValue: data.values[data.values.length - 1], indicators };
      parseAnalysisProposal(proposal, market, generatedAt);
      await this.storage.put(cacheKey, proposal);
      return { proposal, cached: false };
    } catch (error) {
      if (error instanceof AnalysisUnavailable) throw error;
      throw new AnalysisUnavailable('Invalid data, indicator computation or provider response. No recommendation was generated.', 503);
    } finally { this.busy = false; }
  }
}
