import { fetchExchangeData, type ExchangeResult, type MarketExchange } from '../../../services/markets';
import { fetchReferenceMarket, parseGoldHistory, type ReferencePair, type ReferenceResult } from '../../../services/referenceMarkets';
import { MarketDataError } from '../../../services/binance';
import type { GoldHistoryService } from '../../goldHistoryService';

const MINUTE = 60000;

class MarketCache<K, V> {
  private entries = new Map<K, { value: V; expires: number }>();
  private pending = new Map<K, Promise<V>>();

  load(key: K, fetchValue: () => Promise<V>, lifetime: (value: V) => number): Promise<V> {
    const now = Date.now();
    const cached = this.entries.get(key);
    if (cached && cached.expires > now) return Promise.resolve(cached.value);
    const running = this.pending.get(key);
    if (running) return running;
    const request = fetchValue().then(value => {
      this.entries.set(key, { value, expires: Date.now() + lifetime(value) });
      return value;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, request);
    return request;
  }
}

export class MarketService {
  private crypto = new MarketCache<MarketExchange, ExchangeResult[]>();
  private reference = new MarketCache<ReferencePair, ReferenceResult>();

  constructor(private gold: GoldHistoryService, private fetcher: typeof fetch) {}

  exchange(exchange: MarketExchange) {
    return this.crypto.load(exchange, () => fetchExchangeData(exchange, { fetcher: this.fetcher }), rows =>
      Math.max(15000, ...rows.map(row => 'error' in row ? (row.retryAt ?? 0) - Date.now() : 0)),
    );
  }

  snapshot(pair: ReferencePair) {
    return this.reference.load(pair, () => fetchReferenceMarket(pair, {
      fetcher: this.fetcher,
      loadGoldHistory: async () => {
        const { body, fetchedAt, retry } = await this.gold.load();
        if ('error' in body) throw new MarketDataError(body.error, retry ? Date.now() + retry * 1000 : undefined);
        return { points: parseGoldHistory(body), fetchedAt: fetchedAt!, kind: 'daily-average' };
      },
    }), value => pair === 'XAU/USD'
      ? Math.max(15000, (value.quoteRetryAt ?? 0) - Date.now())
      : Math.max(value.quoteError || value.historyError ? 15000 : 10 * MINUTE, value.retryAt - Date.now()),
    );
  }
}
