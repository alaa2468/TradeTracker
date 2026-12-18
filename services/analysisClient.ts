import { parseAnalysisProposal, record, type AnalysisMarket, type AnalysisProposal } from './analysisContract';
import { backendOrigin } from './backendOrigin';
import { retryDeadline } from './binance';

export class AnalysisRequestError extends Error {
  constructor(message: string, readonly retryAt = 0) { super(message); }
}
export interface AnalysisState { loading: boolean; proposal?: AnalysisProposal; error?: string; retryAt: number; cached?: boolean }
export async function requestAnalysis(market: AnalysisMarket, token: string, backendUrl: string | undefined,
  signal: AbortSignal, fetcher = fetch): Promise<{ proposal: AnalysisProposal; cached: boolean }> {
  if (!backendUrl) throw new AnalysisRequestError('Analysis Unavailable: configure the TradeTrack API URL first.');
  let origin: string;
  try { origin = backendOrigin(backendUrl); }
  catch { throw new AnalysisRequestError('Use an HTTPS or local Wi-Fi HTTP backend origin without a path or credentials.'); }
  if (token.length < 24 || token.length > 4096) throw new AnalysisRequestError('Please sign in again.');
  const response = await fetcher(`${origin}/v1/analysis`, { method: 'POST', credentials: 'omit', cache: 'no-store', signal,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(market) });
  if (!response.ok) {
    const retryAt = response.status === 429 ? retryDeadline(response.headers.get('Retry-After'), Date.now()) : 0;
    let message = retryAt ? 'Analysis Unavailable: the backend is rate limiting requests.'
      : 'Analysis Unavailable: the backend could not complete the request.';
    try {
      const { error } = record(await response.json());
      if (typeof error === 'string' && error.trim() && error.length <= 600) message = error;
    } catch (error) {
      if (signal.aborted) throw error;
    }
    throw new AnalysisRequestError(message, retryAt);
  }
  const payload = record(await response.json());
  if (typeof payload.cached !== 'boolean') throw new AnalysisRequestError('Analysis response is invalid.');
  return { proposal: parseAnalysisProposal(payload.proposal, market), cached: payload.cached };
}
export class AnalysisFeed {
  state: AnalysisState = { loading: false, retryAt: 0 };
  private active = false;
  private epoch = 0;
  private controller?: AbortController;
  constructor(private market: AnalysisMarket, private publish: (state: AnalysisState) => void,
    private backendUrl?: string, private load = requestAnalysis) {}
  private emit(state: AnalysisState) { this.state = state; this.publish(state); }
  setActive(active: boolean) {
    this.active = active;
    if (!active) { this.epoch++; this.controller?.abort(); this.controller = undefined; this.emit({ ...this.state, loading: false }); }
  }
  async analyze(token: string) {
    if (!this.active || this.state.loading || this.state.retryAt > Date.now()) return;
    const epoch = ++this.epoch, controller = new AbortController(); this.controller = controller;
    this.emit({ loading: true, retryAt: 0 });
    const timer = setTimeout(() => {
      if (this.epoch !== epoch) return;
      this.epoch++; controller.abort(); this.controller = undefined;
      this.emit({ loading: false, retryAt: 0, error: 'Analysis Unavailable: request timed out. Try again later.' });
    }, 45000);
    try {
      const result = await this.load(this.market, token, this.backendUrl, controller.signal);
      if (this.epoch !== epoch || controller.signal.aborted) return;
      this.emit({ loading: false, retryAt: Date.now() + 10000, ...result });
    } catch (error) {
      if (this.epoch !== epoch || controller.signal.aborted) return;
      this.emit({ loading: false, retryAt: error instanceof AnalysisRequestError ? error.retryAt : 0,
        error: error instanceof AnalysisRequestError ? error.message : 'Analysis Unavailable: connection failed or the response was invalid. No fallback recommendation was generated.' });
    } finally { clearTimeout(timer); if (this.epoch === epoch) this.controller = undefined; }
  }
}
