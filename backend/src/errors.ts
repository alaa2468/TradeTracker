import type { ErrorRequestHandler } from 'express';
import { AnalysisUnavailable } from '../analysisData';

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly retryAt?: number) {
    super(message);
  }
}

export const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (response.headersSent) { next(error); return; }
  if (error instanceof HttpError || error instanceof AnalysisUnavailable) {
    if (error.retryAt) response.set('Retry-After', String(Math.max(1, Math.ceil((error.retryAt - Date.now()) / 1000))));
    response.status(error.status).json({ error: error.message });
    return;
  }
  const status = (error as { status?: number } | null)?.status;
  if (status === 400 || status === 413 || status === 415) {
    const messages = { 400: 'Invalid JSON body.', 413: 'Request body is too large.', 415: 'Unsupported request encoding or media type.' };
    response.status(status).json({ error: messages[status] });
    return;
  }
  response.status(500).json({ error: 'Backend request failed.' });
};
