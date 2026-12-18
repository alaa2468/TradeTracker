import { parseGoldHistory } from '../services/referenceMarkets';
import type { HistoryStorage } from './historyCache';

interface Cached { fetchedAt: number; rows: { day: string; avg_price: number }[] }
const HOUR = 3600000;
const DAY = 86400000;

export class GoldHistoryService {
  private pending?: Promise<{ body: Cached['rows'] | { error: string }; status: number; retry?: number; fetchedAt?: number }>;

  constructor(private storage: HistoryStorage, private apiKey?: string,
    private fetcher: typeof fetch = (...args) => fetch(...args)) {}

  load() {
    this.pending ??= this.read().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async read() {
    if (!this.apiKey) return { body: { error: 'Gold daily history needs a server-only free API key. Spot prices do not.' }, status: 503 };
    const now = Date.now();
    const cached = await this.storage.get<Cached>('daily');
    if (cached && now >= cached.fetchedAt && now - cached.fetchedAt < DAY) return { body: cached.rows, status: 200, fetchedAt: cached.fetchedAt };
    const nextAttempt = await this.storage.get<number>('nextAttempt') ?? 0;
    if (nextAttempt > now) return { body: { error: 'Gold history cooldown; try later' }, status: 429, retry: Math.ceil((nextAttempt - now) / 1000) };
    await this.storage.put('nextAttempt', now + HOUR); // <=1 call/hour globally, including failures/restarts.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      // Exclude today's incomplete daily aggregation. Never request premium intervals.
      const today = Math.floor(now / DAY) * DAY;
      const url = new URL('https://api.gold-api.com/history');
      url.search = new URLSearchParams({ symbol: 'XAU', startTimestamp: String((today - 45 * DAY) / 1000),
        endTimestamp: String(today / 1000 - 1), groupBy: 'day', aggregation: 'avg', orderBy: 'asc' }).toString();
      const response = await this.fetcher(url.toString(), { method: 'GET', headers: { 'x-api-key': this.apiKey, Accept: 'application/json' }, signal: controller.signal, redirect: 'manual' });
      if (!response.ok) {
        if (response.status === 429) {
          const header = response.headers.get('Retry-After');
          const numeric = header !== null && /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header ?? '') - now;
          const delay = Number.isFinite(numeric) ? Math.max(HOUR, numeric) : HOUR;
          await this.storage.put('nextAttempt', now + delay);
          return { body: { error: 'Gold provider history rate limit' }, status: 429, retry: Math.ceil(delay / 1000) };
        }
        return { body: { error: 'Gold daily history unavailable from provider' }, status: 503 };
      }
      const points = parseGoldHistory(await response.json());
      if (points.some(p => Date.parse(p.date) >= today || Date.parse(p.date) < today - 45 * DAY)) throw new Error('Invalid history dates');
      const rows = points.map(p => ({ day: p.date, avg_price: p.value }));
      await this.storage.put<Cached>('daily', { fetchedAt: now, rows });
      return { body: rows, status: 200, fetchedAt: now };
    } catch { return { body: { error: 'Gold history unavailable; no replacement data generated' }, status: 503 }; }
    finally { clearTimeout(timer); }
  }
}
