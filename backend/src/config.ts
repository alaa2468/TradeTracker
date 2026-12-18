import { resolve } from 'node:path';

export function readConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const database = production || env.PGHOST ? {
    host: env.PGHOST, user: env.PGUSER, database: env.PGDATABASE, password: env.PGPASSWORD,
    ssl: env.PGHOST === 'db' || env.PGHOST === '127.0.0.1' || env.PGHOST?.startsWith('/')
      ? false : { rejectUnauthorized: true },
  } : undefined;
  if (database && (!database.host || !database.user || !database.database || !database.password)) {
    throw new Error('PostgreSQL requires PGHOST, PGUSER, PGDATABASE and PGPASSWORD.');
  }
  const port = Number(env.PORT ?? '3001');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535.');

  const corsOrigins = (env.CORS_ORIGINS ?? (production ? '' : 'http://localhost:8081')).split(',').map(value => value.trim()).filter(Boolean);
  for (const value of corsOrigins) {
    const url = URL.parse(value);
    if (!url || (production && url.protocol !== 'https:') || !['http:', 'https:'].includes(url.protocol) || url.origin !== value) {
      throw new Error('CORS_ORIGINS must contain HTTP(S) origins.');
    }
  }
  const accessCode = env.AI_ACCESS_CODE?.trim();
  return {
    database,
    trustProxy: env.TRUST_PROXY === '1',
    host: env.HOST || '127.0.0.1',
    port,
    corsOrigins,
    statePath: resolve(env.TRADETRACK_STATE_FILE || '.data/state.json'),
    goldKey: env.GOLD_API_KEY?.trim() || undefined,
    groqKey: env.AI_FREE_TIER_CONFIRMED === 'true' ? env.GROQ_API_KEY?.trim() : undefined,
    accessCode: accessCode && /^[\x21-\x7e]{24,128}$/.test(accessCode) ? accessCode : undefined,
  };
}

export type Config = ReturnType<typeof readConfig>;
