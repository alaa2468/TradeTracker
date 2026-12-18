import { currentToken } from './account';
import { backendOrigin } from './backendOrigin';
import { MarketDataError, retryDeadline } from './binance';
import { MARKET_ASSETS, type ExchangeResult, type MarketExchange } from './markets';
import { validDate, type ReferencePair, type ReferenceResult } from './referenceMarkets';

async function get(backendUrl: string, path: string, signal?: AbortSignal, fetcher = fetch): Promise<unknown> {
  let origin: string;
  try { origin = backendOrigin(backendUrl); }
  catch { throw new MarketDataError('The market backend URL must be an HTTPS or local Wi-Fi HTTP origin.'); }
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  if (signal?.aborted) abort();
  const timer = setTimeout(abort, 15000);
  try {
    const response = await fetcher(origin + path, {
      signal: controller.signal, credentials: 'omit', headers: { ...(currentToken() ? { Authorization: 'Bearer ' + currentToken() } : {}), Accept: 'application/json' },
    });
    if (response.status === 429) throw new MarketDataError('The backend is rate limiting market requests.',
      retryDeadline(response.headers.get('Retry-After'), Date.now()));
    if (!response.ok) throw new MarketDataError(`Market backend returned HTTP ${response.status}.`);
    try { return await response.json(); }
    catch (error) {
      if (controller.signal.aborted) throw error;
      throw new MarketDataError('The market backend returned unreadable JSON.');
    }
  } catch (error) {
    if (signal?.aborted || error instanceof MarketDataError) throw error;
    throw new MarketDataError(controller.signal.aborted
      ? 'The market backend did not respond in time.'
      : 'Could not reach the market backend. Check the server and your connection.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function check(valid: unknown): asserts valid {
  if (!valid) throw new MarketDataError('Invalid data from the market backend.');
}

function record(value: unknown): Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function timestamp(value: unknown): value is number {
  return positive(value) && Number.isSafeInteger(value) && value <= 8640000000000000;
}

function errorText(value: unknown) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 600;
}

export async function fetchBackendExchange(backendUrl: string, exchange: MarketExchange, signal?: AbortSignal, fetcher = fetch): Promise<ExchangeResult[]> {
  const rows = await get(backendUrl, `/v1/markets/crypto/${exchange}`, signal, fetcher);
  check(Array.isArray(rows) && rows.length === 4);
  const seen = new Set<string>();
  for (const input of rows) {
    const row = record(input);
    check(MARKET_ASSETS.some(asset => asset === row.asset) && (row.resource === 'quote' || row.resource === 'history'));
    const key = `${row.asset}:${row.resource}`;
    check(!seen.has(key));
    seen.add(key);
    if (row.error !== undefined) {
      check(errorText(row.error) && row.value === undefined && (row.retryAt === undefined || timestamp(row.retryAt)));
      continue;
    }
    const value = record(row.value);
    check(timestamp(value.fetchedAt));
    if (row.resource === 'quote') { check(positive(value.price)); continue; }
    check(Array.isArray(value.candles) && value.candles.length >= 2 && value.candles.length <= 24);
    let previousOpenTime: number | undefined;
    for (const input of value.candles) {
      const candle = record(input);
      const openTime = candle.openTime;
      check(timestamp(openTime) && timestamp(candle.closeTime)
        && candle.closeTime === openTime + 3599999 && positive(candle.close));
      check(previousOpenTime === undefined || openTime === previousOpenTime + 3600000);
      previousOpenTime = openTime;
    }
  }
  return rows as ExchangeResult[];
}

export async function fetchBackendReference(backendUrl: string, pair: ReferencePair, signal?: AbortSignal, fetcher = fetch): Promise<ReferenceResult> {
  const value = await get(backendUrl, `/v1/markets/reference?pair=${encodeURIComponent(pair)}`, signal, fetcher);
  const row = record(value);
  const gold = pair === 'XAU/USD';
  check((row.retryAt === 0 || timestamp(row.retryAt)) && (row.quoteRetryAt === undefined || timestamp(row.quoteRetryAt)));
  check(row.quote === undefined ? errorText(row.quoteError) : row.quoteError === undefined);
  check(row.history === undefined ? errorText(row.historyError) : row.historyError === undefined);
  if (row.quote !== undefined) {
    const quote = record(row.quote);
    check(quote.kind === (gold ? 'spot' : 'daily-reference') && timestamp(quote.fetchedAt) && positive(quote.value));
    if (gold) check(typeof quote.asOf === 'string' && Number.isFinite(Date.parse(quote.asOf)));
    else validDate(quote.asOf);
  }
  if (row.history !== undefined) {
    const history = record(row.history);
    check(history.kind === (gold ? 'daily-average' : 'daily-reference') && timestamp(history.fetchedAt)
      && Array.isArray(history.points) && history.points.length > 0 && history.points.length <= 100);
    let previousDate = '';
    for (const input of history.points) {
      const point = record(input);
      const date = validDate(point.date);
      check(date > previousDate && positive(point.value));
      previousDate = date;
    }
  }
  return value as ReferenceResult;
}
