// Standalone Cloudflare Worker, never imported by the mobile application.
// One SQLite-backed Durable Object coordinates the free provider quota globally.
import { GoldHistoryService } from './goldHistoryService';
import { analysisHealth, handleAnalysis, type AIEnv } from './analysis-worker';
export { MarketAnalysis } from './analysis-worker';

interface Storage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}
interface ObjectState { storage: Storage }
interface Namespace { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } }
interface Env extends AIEnv { GOLD_API_KEY?: string; GOLD_HISTORY: Namespace }
function json(body: unknown, status = 200, retryAfter?: number) {
  return new Response(JSON.stringify(body), { status, headers: {
    'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Accept',
    'Access-Control-Expose-Headers': 'Retry-After',
    'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
    ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}),
  } });
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health' && !url.search && request.method === 'GET') return analysisHealth(env);
    if (url.pathname === '/v1/analysis') return handleAnalysis(request, env);
    if (url.pathname !== '/v1/gold/history' || url.search) return json({ error: 'Not found' }, 404);
    if (request.method === 'OPTIONS') return json({ available: true });
    if (request.method !== 'GET') return json({ error: 'Only public GET requests are supported' }, 405);
    if (!env.GOLD_API_KEY) return json({ error: 'Gold daily history needs a server-only free API key. Spot prices do not.' }, 503);
    try {
      return await env.GOLD_HISTORY.get(env.GOLD_HISTORY.idFromName('xau-usd-daily-averages')).fetch(request);
    } catch { return json({ error: 'Gold history temporarily unavailable' }, 503); }
  },
};

export class GoldHistory {
  private service: GoldHistoryService;

  constructor(state: ObjectState, env: Env) {
    this.service = new GoldHistoryService(state.storage, env.GOLD_API_KEY);
  }

  async fetch(): Promise<Response> {
    const result = await this.service.load();
    return json(result.body, result.status, result.retry);
  }
}
