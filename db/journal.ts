import type { CheckInInput, CoachSessionState, SessionCheckIn, Trade, TradeInput, TradingSession } from './database';
import type { CoachPreferences } from '../utils/coach';
import { localDateKey } from '../utils/trades';
import { api } from '../services/account';
export type { CheckInInput, SessionCheckIn, CoachSessionState, Trade, TradeInput, TradingSession } from './database';

interface Snapshot {
  trades: Trade[];
  sessions: TradingSession[];
  checkIns: SessionCheckIn[];
  preferences: CoachPreferences;
  states: CoachSessionState[];
}
export const journal = () => api<Snapshot>('/v1/journal');
const payload = (trade: TradeInput) => ({ ...trade, tradeDate: localDateKey(trade.timestamp ? new Date(trade.timestamp) : new Date()) });
export const insertTrade = (trade: TradeInput) => api<void>('/v1/trades', 'POST', payload(trade));
export const updateTrade = (id: number, trade: TradeInput) => api<void>('/v1/trades/' + id, 'PUT', payload(trade));
export const deleteTradeById = (id: number) => api<void>('/v1/trades/' + id, 'DELETE');
export const resetToDemoTrades = () => api<void>('/v1/demo', 'POST');
export const startSession = (input?: CheckInInput) => api<void>('/v1/sessions', 'POST', input);
export const endSession = (id: number) => api<void>('/v1/sessions/' + id + '/end', 'POST');
export const savePostSessionCheckIn = (id: number, input: CheckInInput) => api<void>('/v1/sessions/' + id + '/check-in', 'POST', input);
export const saveCoachPreferences = (preferences: CoachPreferences) => api<void>('/v1/preferences', 'PUT', preferences);
export const saveCoachSessionState = (id: number, dismissed_key: string, break_until: string | null) =>
  api<void>('/v1/sessions/' + id + '/coach', 'PUT', { dismissed_key, break_until });
